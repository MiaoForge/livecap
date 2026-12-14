use super::{STORAGE_ERROR, Storage};
use crate::transcript::{TranscriptEvent, TranslationStatus};
use rusqlite::{Connection, OpenFlags};

impl Storage {
    pub fn search_records(&self, query: &str) -> Result<Vec<i64>, String> {
        let needle = query.trim().to_lowercase();
        if needle.is_empty() {
            return Ok(vec![]);
        }
        // Keep long scans off the writer connection during live recording.
        let path = self.connection()?.path().map(str::to_owned);
        let result = if let Some(path) = path.filter(|p| !p.is_empty()) {
            Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
                .and_then(|db| search(&db, &needle))
        } else {
            search(&*self.connection()?, &needle)
        };
        result.map_err(|_| STORAGE_ERROR.into())
    }
}

fn search(db: &Connection, needle: &str) -> rusqlite::Result<Vec<i64>> {
    let mut statement = db.prepare(
        "SELECT id, title, notes, transcript_text, events,
                (SELECT group_concat(json_extract(j.value,'$.text'),char(10))
                 FROM record_segment_edits s, json_each(s.data) j
                 WHERE s.record_id=records.id)
         FROM records
         UNION ALL
         SELECT -t.id, COALESCE(e.title,'已保存字幕'), COALESCE(e.notes,''),
                COALESCE(e.transcript_text,t.content), NULL, NULL
         FROM transcripts t LEFT JOIN legacy_record_edits e ON e.id=t.id",
    )?;
    let mut rows = statement.query([])?;
    let mut matches = vec![];
    let contains = |text: &str| text.to_lowercase().contains(needle);
    while let Some(row) = rows.next()? {
        let corrected = row.get_ref(3)?.as_str_or_null()?;
        if contains(row.get_ref(1)?.as_str()?)
            || contains(row.get_ref(2)?.as_str()?)
            || corrected.is_some_and(contains)
            || row.get_ref(5)?.as_str_or_null()?.is_some_and(contains)
            || row.get_ref(4)?.as_str_or_null()?.is_some_and(|json| {
                matches_events(json, needle, corrected.is_none())
            })
        {
            matches.push(row.get(0)?);
        }
    }
    Ok(matches)
}

fn matches_events(json: &str, needle: &str, original: bool) -> bool {
    let Ok(events) = serde_json::from_str::<Vec<TranscriptEvent>>(json) else {
        return false;
    };
    let mut source = String::new();
    let mut translation = String::new();
    for token in events.into_iter().flat_map(|e| e.tokens) {
        if original && token.is_final_original() {
            source.push_str(&token.text);
        } else if token.is_final
            && token.translation_status == TranslationStatus::Translation
        {
            translation.push_str(&token.text);
        }
    }
    source.to_lowercase().contains(needle)
        || translation.to_lowercase().contains(needle)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn search_uses_confirmed_lanes_and_saved_corrections() {
        let db =
            Storage::initialize(Connection::open_in_memory().unwrap()).unwrap();
        let legacy = -db.save_transcript("早期字幕").unwrap();
        let frames = serde_json::json!([{
            "session_id":"secret-id", "finished":false,"tokens":[
                {"text":"Live","is_final":true,"translation_status":"none"},
                {"text":"实","is_final":true,"translation_status":"translation"},
                {"text":"cap","is_final":true,"translation_status":"none"},
                {"text":"时","is_final":true,"translation_status":"translation"},
                {"text":"draft","is_final":false,"translation_status":"none"}
            ]
        }]);
        db.connection()
            .unwrap()
            .execute(
                "INSERT INTO records
             (title,notes,created_at,duration_ms,provider,events)
             VALUES ('Talk','50%_done','2026',1,'openai',?1)",
                [frames.to_string()],
            )
            .unwrap();
        let find = |q| db.search_records(q).unwrap();
        assert_eq!(find("早期"), [legacy]);
        for q in [" liveCAP ", "实时", "talk", "%_done"] {
            assert_eq!(find(q), [1]);
        }
        for q in ["secret-id", "draft", "live实", "%_wrong", ""] {
            assert!(find(q).is_empty());
        }
        db.connection()
            .unwrap()
            .execute("UPDATE records SET transcript_text='修正'", [])
            .unwrap();
        assert!(find("livecap").is_empty());
        assert_eq!(find("修正"), [1]);
        assert_eq!(find("实时"), [1]);
    }
}
