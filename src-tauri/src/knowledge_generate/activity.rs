use super::{KnowledgeEntry, KnowledgeSource, MAX_BODY, canonical_source};
use reqwest::Url;
use serde::Serialize;
use serde_json::Value;

#[derive(Clone, Debug, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Activity {
    Plan {
        areas: Vec<String>,
    },
    Searching,
    Searched {
        query: String,
    },
    Read {
        site: String,
    },
    Writing {
        characters: usize,
    },
    Sources {
        sites: Vec<String>,
        count: usize,
        calls: usize,
    },
    Terms {
        count: usize,
        examples: Vec<String>,
    },
    Skipped,
    Retry {
        attempt: u32,
    },
}

pub type Listener<'a> = Option<&'a (dyn Fn(Activity) + Send + Sync)>;

fn host(raw: &str) -> Option<String> {
    let url = Url::parse(&canonical_source(raw, false)?).ok()?;
    url.host_str().map(str::to_owned)
}

impl Activity {
    pub fn sources(sources: &[KnowledgeSource], calls: usize) -> Self {
        let mut sites: Vec<_> = sources
            .iter()
            .filter_map(|source| host(&source.url))
            .collect();
        sites.sort();
        sites.dedup();
        Self::Sources {
            sites,
            count: sources.len(),
            calls,
        }
    }

    pub fn terms(entries: &[KnowledgeEntry]) -> Self {
        Self::Terms {
            count: entries.len(),
            examples: entries
                .iter()
                .take(4)
                .map(|e| format!("{} · {}", e.term, e.translation))
                .collect(),
        }
    }
}

// OpenAI sends one JSON object per SSE data line. Chunk boundaries may
// split a UTF-8 character. Keep only the current line, never the full stream.
#[derive(Default)]
pub struct ResponseStream {
    pending: Vec<u8>,
    characters: usize,
}

impl ResponseStream {
    pub fn push(
        &mut self,
        bytes: &[u8],
        notify: Listener<'_>,
    ) -> Result<Option<Value>, &'static str> {
        for part in bytes.split_inclusive(|byte| *byte == b'\n') {
            if part.len() > MAX_BODY - self.pending.len() {
                return Err("OpenAI 响应超过本地读取上限");
            }
            self.pending.extend_from_slice(part);
            if !part.ends_with(b"\n") {
                continue;
            }
            if let Some(data) = self.pending.strip_prefix(b"data:") {
                if data.trim_ascii() == b"[DONE]" {
                    return Err("响应流缺少最终结果");
                }
                let mut event: Value = serde_json::from_slice(data)
                    .map_err(|_| "无法解析生成进度")?;
                match event["type"].as_str() {
                    Some(
                        "response.completed"
                        | "response.incomplete"
                        | "response.failed"
                        | "response.cancelled",
                    ) => {
                        return Ok(Some(event["response"].take()));
                    }
                    Some("error") => return Err("生成过程中服务返回错误"),
                    _ => {
                        if let Some(notify) = notify
                            && let Some(update) = self.activity(&event)
                        {
                            notify(update);
                        }
                    }
                }
            }
            self.pending.clear();
        }
        Ok(None)
    }

    fn activity(&mut self, event: &Value) -> Option<Activity> {
        match event["type"].as_str()? {
            "response.web_search_call.searching" => Some(Activity::Searching),
            "response.output_text.delta" => {
                let before = self.characters;
                self.characters += event["delta"].as_str()?.chars().count();
                // Never send unfinished JSON or every token to the webview.
                (before == 0 || self.characters / 512 != before / 512)
                    .then_some(Activity::Writing {
                        characters: self.characters,
                    })
            }
            "response.output_item.done" => {
                let item = &event["item"];
                if item["type"] != "web_search_call"
                    || item["status"] != "completed"
                {
                    return None;
                }
                let action = &item["action"];
                match action["type"].as_str()? {
                    "search" => Some(Activity::Searched {
                        query: action["query"]
                            .as_str()
                            .or_else(|| action["queries"][0].as_str())
                            .unwrap_or_default()
                            .chars()
                            .take(120)
                            .collect(),
                    }),
                    "open_page" | "find_in_page" => Some(Activity::Read {
                        site: host(action["url"].as_str()?)?,
                    }),
                    _ => None,
                }
            }
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    #[test]
    fn fragmented_stream_exposes_actions_but_not_partial_model_text() {
        let events = [
            r#"{"type":"response.web_search_call.searching"}"#,
            r#"{"type":"response.output_item.done","item":{"type":"web_search_call","status":"completed","action":{"type":"search","query":"体系结构"}}}"#,
            r#"{"type":"response.output_item.done","item":{"type":"web_search_call","status":"completed","action":{"type":"open_page","url":"https://isca.example.org/papers?q=secret"}}}"#,
            r#"{"type":"response.reasoning_text.delta","delta":"private"}"#,
            r#"{"type":"response.output_text.delta","delta":"partial"}"#,
            r#"{"type":"response.output_text.delta","delta":"partial"}"#,
            r#"{"type":"response.completed","response":{"status":"completed","usage":{"input_tokens":123}}}"#,
        ];
        let data: String = events
            .iter()
            .map(|event| format!("event: test\r\ndata: {event}\r\n\r\n"))
            .collect();
        let mut stream = ResponseStream::default();
        let log = Mutex::new(Vec::new());
        let notify = |event| log.lock().unwrap().push(event);
        let result = data
            .as_bytes()
            .chunks(1)
            .find_map(|part| stream.push(part, Some(&notify)).unwrap())
            .unwrap();
        assert_eq!(result["usage"]["input_tokens"], 123);
        assert!(matches!(&log.lock().unwrap()[..],[
            Activity::Searching, Activity::Searched{query},
            Activity::Read{site}, Activity::Writing { characters: 7 }
        ] if query == "体系结构" && site == "isca.example.org"));
    }

    #[test]
    fn incomplete_and_broken_streams_are_not_treated_as_successes() {
        let mut stream = ResponseStream::default();
        let end = b"data: {\"type\":\"response.incomplete\",\"response\":{\"status\":\"incomplete\"}}\n\n";
        let result = stream.push(end, None).unwrap().unwrap();
        assert_eq!(result["status"], "incomplete");
        for data in ["data: [DONE]\n", "data: invalid\n"] {
            assert!(
                ResponseStream::default()
                    .push(data.as_bytes(), None)
                    .is_err()
            );
        }
    }
}
