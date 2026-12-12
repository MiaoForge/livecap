use crate::{
    records::{RecordingsDirectory, open_audio, read_audio_range},
    storage::Storage,
};
use std::fs::File;
use tauri::{
    Manager, UriSchemeContext, UriSchemeResponder, Wry,
    http::{Method, Request, Response, StatusCode, header},
};

// A WebView often requests the entire remainder of a WAV. Bound each
// response so a seek never queues the rest of a multi-hour recording.
const WINDOW: u64 = 256 * 1024;

pub fn handle(
    context: UriSchemeContext<'_, Wry>,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    if context.webview_label() != "main" {
        responder.respond(empty(StatusCode::FORBIDDEN));
        return;
    }
    let app = context.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let response = serve(&request, |id| {
            let name = app.state::<Storage>().record_audio_file(id)?;
            let directory = app.state::<RecordingsDirectory>();
            open_audio(&directory.0, &name)
        });
        responder.respond(response);
    });
}

fn empty(status: StatusCode) -> Response<Vec<u8>> {
    Response::builder().status(status).body(Vec::new()).unwrap()
}

fn serve(
    request: &Request<Vec<u8>>,
    open: impl FnOnce(i64) -> Result<(File, u64), String>,
) -> Response<Vec<u8>> {
    if !matches!(*request.method(), Method::GET | Method::HEAD) {
        return empty(StatusCode::METHOD_NOT_ALLOWED);
    }
    let Some(id) = request
        .uri()
        .path()
        .strip_prefix('/')
        .and_then(|path| path.strip_suffix(".wav"))
        .and_then(|id| id.parse::<i64>().ok())
        .filter(|id| *id > 0)
    else {
        return empty(StatusCode::NOT_FOUND);
    };
    let Ok((file, size)) = open(id) else {
        return empty(StatusCode::NOT_FOUND);
    };
    let response = Response::builder()
        .header(header::CONTENT_TYPE, "audio/wav")
        .header(header::CACHE_CONTROL, "no-store")
        .header(header::ACCEPT_RANGES, "bytes");
    if request.method() == Method::HEAD {
        return response
            .header(header::CONTENT_LENGTH, size)
            .body(Vec::new())
            .unwrap();
    }

    let range = request.headers().get(header::RANGE);
    let bounds = match range {
        Some(value) => value.to_str().ok().and_then(|s| byte_range(s, size)),
        None => size.checked_sub(1).map(|end| (0, end)),
    };
    let Some((start, end)) = bounds else {
        return response
            .status(StatusCode::RANGE_NOT_SATISFIABLE)
            .header(header::CONTENT_RANGE, format!("bytes */{size}"))
            .body(Vec::new())
            .unwrap();
    };
    let end = end.min(start.saturating_add(WINDOW - 1));
    let length = (end - start + 1) as usize;
    let Ok(bytes) = read_audio_range(file, size, start, length) else {
        return empty(StatusCode::INTERNAL_SERVER_ERROR);
    };
    let response = if range.is_some() || length as u64 != size {
        response.status(StatusCode::PARTIAL_CONTENT).header(
            header::CONTENT_RANGE,
            format!("bytes {start}-{end}/{size}"),
        )
    } else {
        response
    };
    response
        .header(header::CONTENT_LENGTH, length)
        .body(bytes)
        .unwrap()
}

// Media requests use a single inclusive byte range, sometimes just a
// two-byte probe or a suffix to inspect the end of the file.
fn byte_range(value: &str, size: u64) -> Option<(u64, u64)> {
    let last = size.checked_sub(1)?;
    let (from, to) = value.strip_prefix("bytes=")?.split_once('-')?;
    if from.is_empty() {
        let count = to.parse::<u64>().ok()?;
        return (count > 0).then_some((size.saturating_sub(count), last));
    }
    let start = from.parse::<u64>().ok()?;
    let end = if to.is_empty() {
        last
    } else {
        to.parse::<u64>().ok()?.min(last)
    };
    (start <= end).then_some((start, end))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Seek, SeekFrom, Write};
    use uuid::Uuid;

    #[test]
    fn seeks_in_large_recording_without_sending_intervening_audio() {
        let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
        std::fs::create_dir(&dir).unwrap();
        let name = format!("{}.wav", Uuid::new_v4());
        let path = dir.join(&name);
        let size = 3600 * 48000 + 44;
        let mut file = File::create(&path).unwrap();
        file.write_all(b"RIFF").unwrap();
        file.seek(SeekFrom::Start(size - 4)).unwrap();
        file.write_all(b"tail").unwrap();
        drop(file);

        let get = |method: Method, range: Option<&str>| {
            let mut builder = Request::builder()
                .method(method)
                .uri("recording://localhost/42.wav?attempt=1");
            if let Some(range) = range {
                builder = builder.header(header::RANGE, range);
            }
            serve(&builder.body(vec![]).unwrap(), |id| {
                assert_eq!(id, 42);
                open_audio(&dir, &name)
            })
        };
        let head = get(Method::HEAD, None);
        assert_eq!(head.status(), 200);
        assert!(head.body().is_empty());
        assert_eq!(head.headers()[header::CONTENT_LENGTH], size.to_string());
        assert_eq!(head.headers()[header::ACCEPT_RANGES], "bytes");
        for range in [None, Some("bytes=0-")] {
            let first = get(Method::GET, range);
            assert_eq!(first.status(), 206);
            assert_eq!(first.body().len(), WINDOW as usize);
            assert_eq!(&first.body()[..4], b"RIFF");
            assert_eq!(first.headers()[header::CONTENT_TYPE], "audio/wav");
            assert_eq!(
                first.headers()[header::CONTENT_RANGE],
                format!("bytes 0-{}/{size}", WINDOW - 1)
            );
        }
        let probe = get(Method::GET, Some("bytes=0-1"));
        assert_eq!(probe.body(), b"RI");
        let near_end = format!("bytes={}-", size - 4);
        for range in ["bytes=-4", &near_end] {
            let tail = get(Method::GET, Some(range));
            assert_eq!(tail.body(), b"tail");
            assert_eq!(tail.headers()[header::CONTENT_LENGTH], "4");
        }
        let invalid = get(Method::GET, Some("bytes=999999999-"));
        assert_eq!(invalid.status(), 416);
        assert_eq!(
            invalid.headers()[header::CONTENT_RANGE],
            format!("bytes */{size}")
        );
        std::fs::remove_file(path).unwrap();
        std::fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn handles_end_bounds_and_rejects_invalid_ranges() {
        assert_eq!(byte_range("bytes=9-99", 10), Some((9, 9)));
        assert_eq!(byte_range("bytes=-99", 10), Some((0, 9)));
        assert_eq!(byte_range("bytes=0-", 0), None);
        for range in [
            "bytes=1-0",
            "bytes=10-",
            "bytes=-0",
            "items=0-1",
            "bytes=1-2,4-5",
            "bytes=-",
            "bytes=bad-",
        ] {
            assert_eq!(byte_range(range, 10), None);
        }
    }

    #[test]
    fn only_accepts_record_ids_and_read_methods() {
        for (method, path, code) in [
            (Method::POST, "/1.wav", 405),
            (Method::GET, "/../external.wav", 404),
            (Method::GET, "/0.wav", 404),
            (Method::GET, "/42.wav/3.wav", 404),
        ] {
            let request = Request::builder()
                .uri(path)
                .method(method)
                .body(vec![])
                .unwrap();
            assert_eq!(serve(&request, |_| panic!()).status(), code);
        }
    }
}
