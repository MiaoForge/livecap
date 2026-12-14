use super::{Input, LIMIT, Source, SummaryKind, summarize_request};
use crate::{
    language::Language, openai_responses::Target, records::RecordInsights,
    usage::Tokens,
};
use reqwest::header::HeaderValue;
use std::collections::HashSet;

impl Input {
    // Keep source IDs stable across follow-up questions. Only split a long
    // line when the whole transcript would exceed a single request.
    fn bounded_sources(self) -> Vec<Source> {
        if self.cost() <= LIMIT {
            return self.sources;
        }
        let mut result = Vec::new();
        for mut source in self.sources {
            let mut rest = source.text.as_str();
            while let Some((end, _)) = rest.char_indices().nth(2000) {
                result.push(Source {
                    id: result.len() + 1,
                    text: rest[..end].into(),
                    timestamp: source.timestamp.clone(),
                    start_ms: source.start_ms,
                });
                rest = &rest[end..];
            }
            source.text = rest.into();
            source.id = result.len() + 1;
            result.push(source);
        }
        result
    }

    fn cost(&self) -> usize {
        self.sources.iter().map(Source::cost).sum()
    }

    fn pages(self) -> Vec<Input> {
        let mut pages = vec![Input::default()];
        let mut remaining = LIMIT;
        for mut source in self.bounded_sources() {
            let cost = source.cost();
            if cost > remaining {
                pages.push(Input::default());
                remaining = LIMIT;
            }
            let page = pages.last_mut().unwrap();
            source.id = page.sources.len() + 1;
            page.sources.push(source);
            remaining -= cost;
        }
        pages
    }

    pub(super) fn for_question(self, question: &str) -> Self {
        if self.cost() <= LIMIT {
            return self;
        }
        let sources = self.bounded_sources();
        let query = terms(question);
        let mut ranked: Vec<_> = sources
            .iter()
            .enumerate()
            .map(|(index, source)| {
                let score = terms(&source.text).intersection(&query).count();
                (std::cmp::Reverse(score), index)
            })
            .collect();
        ranked.sort_unstable();
        let mut chosen = vec![false; sources.len()];
        let mut remaining = LIMIT;
        // Reserve space for context throughout the meeting, including its end.
        for (std::cmp::Reverse(score), i) in ranked {
            if score == 0 || remaining < LIMIT / 2 {
                break;
            }
            for j in [i, i.saturating_sub(1), i + 1] {
                if j < sources.len() && !chosen[j] {
                    chosen[j] = true;
                    remaining -= sources[j].cost();
                }
            }
        }
        // Visit both endpoints, then progressively bisect the gaps.
        let mut gaps = std::collections::VecDeque::from([(0, sources.len())]);
        while let Some((lo, hi)) = gaps.pop_front() {
            if lo >= hi || remaining <= 64 {
                continue;
            }
            for j in [hi - 1, lo] {
                if !chosen[j] && sources[j].cost() <= remaining {
                    chosen[j] = true;
                    remaining -= sources[j].cost();
                }
            }
            let mid = (lo + hi) / 2;
            if hi > lo + 2 {
                gaps.push_back((lo + 1, mid));
                gaps.push_back((mid, hi - 1));
            }
        }
        Self {
            sources: sources
                .into_iter()
                .zip(chosen)
                .filter_map(|(source, keep)| keep.then_some(source))
                .collect(),
            truncated: true,
        }
    }
}

impl Source {
    fn cost(&self) -> usize {
        self.text.chars().count() + 64
    }
}

fn terms(text: &str) -> HashSet<String> {
    let mut words = HashSet::new();
    for word in text
        .split(|ch: char| !ch.is_alphanumeric())
        .filter(|s| !s.is_empty())
    {
        if word.is_ascii() {
            words.insert(word.to_ascii_lowercase());
        } else {
            let chars: Vec<char> = word.chars().collect();
            for pair in chars.windows(2) {
                words.insert(pair.iter().collect());
            }
        }
    }
    words
}

pub async fn summarize(
    target: Target<'_>,
    auth: HeaderValue,
    input: Input,
    language: Language,
    include_notes: bool,
    mut account: impl FnMut(Option<Tokens>, usize, usize) -> Result<(), String>,
) -> Result<(RecordInsights, Option<Tokens>), String> {
    let mut pages = input.pages();
    let mut kind = SummaryKind::Final;
    while pages.len() > 1 {
        let mut reduced = Input::default();
        let mut remaining = usize::MAX;
        let count = pages.len();
        for (index, page) in pages.into_iter().enumerate() {
            let (result, usage) = summarize_request(
                target,
                auth.clone(),
                page,
                language,
                false,
                SummaryKind::Section,
            )
            .await;
            account(usage, index + 1, count)?;
            let summary = result?;
            if summary.timeline.is_empty() {
                return Err("分段整理缺少可引用的要点。".into());
            }
            for point in summary.timeline {
                let text = format!(
                    "{} — {} {}",
                    point.title,
                    point.summary,
                    point.details.join(" ")
                );
                reduced.push(&text, point.start_ms, &mut remaining);
            }
        }
        // Each section contributes at most eight bounded timeline points.
        pages = reduced.pages();
        kind = SummaryKind::Merge;
    }
    let (result, usage) = summarize_request(
        target,
        auth,
        pages.pop().unwrap(),
        language,
        include_notes,
        kind,
    )
    .await;
    match result {
        Ok(summary) => Ok((summary, usage)),
        Err(error) => {
            account(usage, 0, 0)?;
            Err(error)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{openai_responses::TextModel, record_ai::check_references};
    use serde_json::{Value, json};
    use std::{
        io::{BufRead, BufReader, Read, Write},
        net::TcpListener,
        thread,
    };

    fn meeting() -> Input {
        let mut input = Input::default();
        let mut remaining = usize::MAX;
        for i in 0..100 {
            let text = match i {
                83 => "变更预算负责人".into(),
                99 => "closing decision".into(),
                _ => "例".repeat(1000),
            };
            input.push(&text, Some(i * 1000), &mut remaining);
        }
        input
    }

    #[test]
    fn retrieval_keeps_global_ids_and_rejects_unseen_citations() {
        let selected = meeting().for_question("预算由谁负责");
        assert!(selected.truncated && selected.cost() <= LIMIT);
        assert_eq!(selected.sources.first().unwrap().id, 1);
        assert_eq!(selected.sources.last().unwrap().id, 100);
        assert!(check_references("决策 [S84] [S100]", &selected).is_ok());
        let missing = (1..100)
            .find(|id| !selected.sources.iter().any(|s| s.id == *id))
            .unwrap();
        assert!(check_references(&format!("[S{missing}]"), &selected).is_err());
    }

    #[test]
    fn very_long_multibyte_line_survives_all_boundaries() {
        let text = "会议".repeat(120000);
        let mut input = Input::default();
        let mut remaining = usize::MAX;
        input.push(&text, Some(17), &mut remaining);
        let pages = input.pages();
        assert!(pages.iter().all(|page| page.cost() <= LIMIT));
        let actual: String = pages
            .into_iter()
            .flat_map(|page| page.sources)
            .map(|s| s.text)
            .collect();
        assert_eq!(actual, text);
    }

    async fn mock_meeting(fail_second: bool) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let server = thread::spawn(move || {
            for request in 0..if fail_second { 2 } else { 3 } {
                let (mut socket, _) = listener.accept().unwrap();
                let mut reader = BufReader::new(&mut socket);
                let mut length = 0;
                loop {
                    let mut line = String::new();
                    assert!(reader.read_line(&mut line).unwrap() > 0);
                    if line == "\r\n" {
                        break;
                    }
                    if let Some((key, value)) = line.split_once(':')
                        && key.eq_ignore_ascii_case("content-length")
                    {
                        length = value.trim().parse().unwrap();
                    }
                }
                let mut bytes = vec![0; length];
                reader.read_exact(&mut bytes).unwrap();
                let payload: Value = serde_json::from_slice(&bytes).unwrap();
                let data: Value =
                    serde_json::from_str(payload["input"].as_str().unwrap())
                        .unwrap();
                let sources = data["sources"].as_array().unwrap();
                let tail = sources.last().unwrap();
                if request > 0 {
                    assert!(
                        tail["text"]
                            .as_str()
                            .unwrap()
                            .contains("closing decision")
                    );
                    assert_eq!(tail["timestamp"], "01:39");
                }
                assert_eq!(data["include_notes"], request == 2);
                let point = if request > 0 {
                    "closing decision"
                } else {
                    "opening"
                };
                let mut generated = json!({
                    "title":"Planning","notes":"Closing decision [S2]",
                    "timeline":[{"sourceId":tail["id"],"title":"Decision",
                        "summary":point,
                        "details":[]}],
                });
                if fail_second && request == 1 {
                    generated["timeline"][0]["sourceId"] = json!(99999);
                }
                let body = json!({"status":"completed","output":[
                    {"type":"message","role":"assistant","content":[
                        {"type":"output_text","text":generated.to_string()}]}],
                    "usage":{"input_tokens":12,"output_tokens":3,
                        "input_tokens_details":{"cached_tokens":0}}})
                .to_string();
                write!(
                    socket,
                    concat!(
                        "HTTP/1.1 200 OK\r\n",
                        "Content-Type: application/json\r\n",
                        "Content-Length: {}\r\nConnection: close\r\n\r\n{}"
                    ),
                    body.len(),
                    body
                )
                .unwrap();
            }
        });
        let mut billed = Vec::new();
        let outcome = summarize(
            TextModel::Luna.at(&url),
            HeaderValue::from_static("test"),
            meeting(),
            Language::En,
            true,
            |tokens, done, total| {
                billed.push((tokens.unwrap().input, done, total));
                Ok(())
            },
        )
        .await;
        server.join().unwrap();
        assert_eq!(billed, [(12, 1, 2), (12, 2, 2)]);
        if fail_second {
            assert!(outcome.is_err());
            return;
        }
        let (result, usage) = outcome.unwrap();
        assert_eq!(usage.unwrap().input, 12);
        assert_eq!(result.source_times[1], Some(99000));
        assert_eq!(result.timeline[0].start_ms, Some(99000));
    }

    #[tokio::test]
    async fn mock_meeting_merges_final_decision_with_original_audio_time() {
        mock_meeting(false).await;
    }

    #[tokio::test]
    async fn invalid_second_section_bills_both_and_skips_merge() {
        mock_meeting(true).await;
    }
}
