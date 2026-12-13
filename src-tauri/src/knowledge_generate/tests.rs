use super::*;
use futures_util::TryStreamExt;
use std::{
    io::{BufRead, BufReader, Read, Write},
    net::TcpListener,
    sync::Mutex,
    thread,
};

const DOCS: &str = "https://clang.llvm.org/docs/IntroductionToTheClangAST.html";
const OTHER_DOCS: &str = "https://llvm.org/docs/LangRef.html";
const SUPPLEMENT_DOCS: &str = "https://llvm.org/docs/TableGen/index.html";

fn request() -> KnowledgeRequest {
    KnowledgeRequest {
        domain: "LLVM / Clang".into(),
        focus: "AST and Sema".into(),
        source_urls: vec![DOCS.into()],
    }
}

fn message(text: &str, annotations: Value) -> Value {
    json!({
        "type": "message", "role": "assistant",
        "content": [{"type": "output_text", "text": text, "annotations": annotations}],
    })
}

fn usage(input: u64, cached: u64, output: u64) -> Value {
    json!({"input_tokens": input, "input_tokens_details": {"cached_tokens": cached}, "output_tokens": output})
}

fn areas() -> Vec<String> {
    ["AST", "Sema", "LLVM IR", "CodeGen"]
        .into_iter()
        .map(str::to_owned)
        .collect()
}

fn plan() -> Value {
    json!({
        "status": "completed",
        "output": [message(&json!({"areas": areas()}).to_string(), json!([]))],
        "usage": usage(200, 0, 50),
    })
}

fn research() -> Value {
    json!({
        "status": "completed",
        "output": [
            {"type": "web_search_call", "status": "completed", "action": {"type": "search", "sources": [
                {"type": "url", "url": DOCS},
                {"type": "url", "url": OTHER_DOCS},
                {"type": "url", "url": "https://llvm.org.evil.net/wrong"},
                {"type": "url", "url": "https://127.0.0.1/local"},
            ]}},
            {"type": "web_search_call", "status": "completed", "action": {"type": "open_page", "url": DOCS}},
            message("The Clang AST represents a parsed program.", json!([
                {"type": "url_citation", "url": DOCS, "title": "Introduction to the Clang AST"}
            ])),
        ],
        "usage": usage(1000, 100, 200),
    })
}

fn research_at(url: &str) -> Value {
    json!({
        "status": "completed",
        "output": [
            {"type": "web_search_call", "status": "completed", "action": {"type": "search", "sources": [{"type": "url", "url": url}]}},
            {"type": "web_search_call", "status": "completed", "action": {"type": "open_page", "url": url}},
            message("Area research brief", json!([{"type": "url_citation", "url": url, "title": "Area documentation"}])),
        ],
        "usage": usage(1000, 100, 200),
    })
}

fn entry_for(area: &str, term: &str, url: &str) -> Value {
    json!({
        "term": term, "coverageArea": area, "aliases": ["AST"], "meaning": "表示解析后的程序结构。",
        "translation": "Clang AST", "example": "Dump the Clang AST.", "sourceUrls": [url],
    })
}

fn entry(term: &str, url: &str) -> Value {
    entry_for("AST", term, url)
}

fn extraction(entries: Value) -> Value {
    json!({
        "status": "completed",
        "output": [message(&json!({"entries": entries}).to_string(), json!([]))],
        "usage": usage(600, 0, 150),
    })
}

fn mock_responses(
    responses: Vec<Value>,
) -> (String, thread::JoinHandle<Vec<Value>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let endpoint =
        format!("http://{}/v1/responses", listener.local_addr().unwrap());
    let thread = thread::spawn(move || {
        responses
            .into_iter()
            .map(|response| {
                let (mut socket, _) = listener.accept().unwrap();
                socket
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                let mut reader = BufReader::new(&mut socket);
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                assert!(line.starts_with("POST /v1/responses "));
                let mut length = None;
                loop {
                    line.clear();
                    assert_ne!(reader.read_line(&mut line).unwrap(), 0);
                    if line == "\r\n" {
                        break;
                    }
                    if let Some((name, value)) = line.split_once(':')
                        && name.eq_ignore_ascii_case("content-length")
                    {
                        length = Some(value.trim().parse::<usize>().unwrap());
                    }
                }
                let mut bytes = vec![0; length.unwrap()];
                reader.read_exact(&mut bytes).unwrap();
                let request: Value = serde_json::from_slice(&bytes).unwrap();
                let (kind, body) = if request["stream"] == true
                    && request["tools"][0]["type"] == "web_search"
                    && response["status"] == "completed"
                {
                    let start = json!({
                        "type":"response.web_search_call.searching"
                    });
                    let end = json!({
                        "type":"response.completed", "response":response
                    });
                    (
                        "text/event-stream",
                        format!("data: {start}\n\ndata: {end}\n\n"),
                    )
                } else {
                    ("application/json", response.to_string())
                };
                write!(
                    socket,
                    concat!(
                        "HTTP/1.1 200 OK\r\nContent-Type: {}\r\n",
                        "Content-Length: {}\r\nConnection: close\r\n\r\n{}"
                    ),
                    kind,
                    body.len(),
                    body
                )
                .unwrap();
                request
            })
            .collect()
    });
    (endpoint, thread)
}

#[tokio::test]
async fn plans_areas_then_retrieves_and_extracts_all_supported_terms() {
    let (endpoint, mock) = mock_responses(vec![
        plan(),
        research(),
        research(),
        research(),
        research(),
        extraction(json!([
            entry("Clang AST", DOCS),
            entry("Invalid", "https://clang.llvm.org/invented.html"),
        ])),
        extraction(json!([entry_for("Sema", "Clang AST", DOCS)])),
        extraction(json!([entry_for("LLVM IR", "LLVM IR", DOCS)])),
        extraction(json!([entry_for("CodeGen", "CodeGen", DOCS)])),
    ]);
    let progress = Mutex::new(Vec::new());
    let cache = generate(
        TextModel::Terra.at(&endpoint),
        HeaderValue::from_static("Bearer fixture"),
        &request(),
        |event| progress.lock().unwrap().push(event),
    )
    .await
    .unwrap();
    let requests = mock.join().unwrap();
    assert_eq!(requests.len(), 9);
    assert!(requests[0].get("tools").is_none());
    assert_eq!(requests[0]["text"]["format"]["type"], "json_schema");
    let search = &requests[1];
    for request in &requests {
        assert_eq!(request["model"], "gpt-6.1-terra");
        assert!(request.get("max_output_tokens").is_none());
    }
    assert_eq!(search["reasoning"]["effort"], "medium");
    assert_eq!(search["store"], false);
    assert_eq!(search["context_management"][0]["type"], "compaction");
    assert_eq!(search["tool_choice"], "required");
    assert_eq!(search["tools"][0]["type"], "web_search");
    assert_eq!(
        search["tools"][0]["filters"]["allowed_domains"],
        json!(["llvm.org"])
    );
    assert_eq!(search["include"], json!(["web_search_call.action.sources"]));
    assert_eq!(search["max_tool_calls"], 4);
    let input: Value =
        serde_json::from_str(search["input"].as_str().unwrap()).unwrap();
    assert_eq!(input["starting_urls"], json!([DOCS]));
    assert_eq!(input["coverage_area"], "AST");

    let extract = &requests[5];
    assert!(extract.get("tools").is_none());
    assert_eq!(extract["store"], false);
    assert_eq!(extract["text"]["format"]["type"], "json_schema");
    assert_eq!(extract["text"]["format"]["strict"], true);
    let schema = &extract["text"]["format"]["schema"];
    assert!(schema["properties"]["entries"].get("maxItems").is_none());
    assert_eq!(
        schema["properties"]["entries"]["items"]["properties"]["coverageArea"]
            ["enum"],
        json!(["AST"])
    );
    assert!(extract.get("max_output_tokens").is_none());
    let input: Value =
        serde_json::from_str(extract["input"].as_str().unwrap()).unwrap();
    assert_eq!(input["retrieved_urls"], json!([DOCS, OTHER_DOCS]));
    assert_eq!(input["coverage_areas"], json!(["AST"]));
    for (request, area) in requests[5..9].iter().zip(areas()) {
        let input: Value =
            serde_json::from_str(request["input"].as_str().unwrap()).unwrap();
        assert_eq!(input["coverage_areas"], json!([area]));
        assert_eq!(
            input["research_brief"]
                .as_str()
                .unwrap()
                .matches("## Coverage area:")
                .count(),
            1
        );
    }

    assert_eq!(cache.sources.len(), 1);
    assert_eq!(cache.sources[0].url, DOCS);
    assert_eq!(cache.sources[0].title, "Introduction to the Clang AST");
    assert_eq!(cache.entries.len(), 3);
    assert_eq!(cache.entries[0].term, "Clang AST");
    assert_eq!(cache.usage.web_search_calls, 8);
    assert_eq!(cache.usage.input_tokens, 6600);
    assert_eq!(cache.usage.cached_input_tokens, 400);
    assert_eq!(cache.usage.output_tokens, 1450);
    assert!(!cache.usage.incomplete);
    assert!((cache.usage.estimated_usd.unwrap() - 0.09347).abs() < 1e-10);
    cache.validate_generated().unwrap();
    let events = progress.lock().unwrap();
    assert_eq!(events.first().unwrap().stage, "planning");
    assert!(events.iter().any(|e| matches!(e.activity,
        Some(Activity::Plan {ref areas}) if areas.len()==4)));
    assert!(
        events
            .iter()
            .any(|e| matches!(e.activity, Some(Activity::Searching))
                && e.area.as_deref() == Some("AST"))
    );
    assert!(events.iter().any(|e| matches!(
        e.activity,
        Some(Activity::Sources {
            count: 2,
            calls: 2,
            ..
        })
    )));
    assert!(
        events.iter().any(|e| matches!(
            e.activity,
            Some(Activity::Terms { count: 1, .. })
        ))
    );
    assert_eq!(
        events
            .iter()
            .filter(|event| event.stage == "researching"
                && !matches!(event.activity, Some(Activity::Searching)))
            .count(),
        8
    );
    let completed = events
        .iter()
        .find(|event| event.completed == 4 && event.total == 4)
        .unwrap();
    assert_eq!(completed.area.as_deref(), Some("CodeGen"));
    assert_eq!(events.last().unwrap().stage, "extracting");
}

#[tokio::test]
async fn rejects_search_without_a_completed_search_action_before_extraction() {
    let response = json!({
        "status": "completed",
        "output": [message("Made-up summary", json!([{"type": "url_citation", "url": DOCS}]))],
    });
    let (endpoint, mock) = mock_responses(vec![plan(), response]);
    let error = generate(
        TextModel::Luna.at(&endpoint),
        HeaderValue::from_static("Bearer fixture"),
        &request(),
        |_| {},
    )
    .await
    .unwrap_err();
    assert_eq!(error, format!("{NO_SEARCH}{FAILURE_NOTE}"));
    assert_eq!(mock.join().unwrap().len(), 2);
}

#[tokio::test]
async fn reports_when_openai_truncates_the_result() {
    let response = json!({
        "status": "incomplete",
        "incomplete_details": {"reason": "max_output_tokens"},
    });
    let (endpoint, mock) = mock_responses(vec![response]);
    let error = generate(
        TextModel::Luna.at(&endpoint),
        HeaderValue::from_static("Bearer fixture"),
        &request(),
        |_| {},
    )
    .await
    .unwrap_err();
    assert_eq!(error, format!("模型输出达到长度上限。{FAILURE_NOTE}"));
    assert_eq!(mock.join().unwrap().len(), 1);
}

fn truncated_research(text: &str) -> Value {
    let mut response = research();
    response["status"] = json!("incomplete");
    response["incomplete_details"] = json!({"reason": "max_output_tokens"});
    response["output"][2]["content"][0]["text"] = json!(text);
    response
}

#[tokio::test]
async fn truncated_research_reuses_complete_lines_without_another_search() {
    let line = "AST | parsed program | [Clang](https://clang.llvm.org)";
    let response = truncated_research(&format!(
        "Inventory\n{line}\nSema | analysis | [Cl"
    ));
    let (endpoint, mock) = mock_responses(vec![response]);
    let (responses, brief, sources, calls) = research_area(
        &Client::new(),
        TextModel::Luna.at(&endpoint),
        &HeaderValue::from_static("Bearer fixture"),
        &request(),
        true,
        "AST",
        None,
    )
    .await
    .unwrap();
    assert_eq!(brief, line);
    assert_eq!(sources[0].url, DOCS);
    assert_eq!(calls, 2);
    assert_eq!(
        sum_usage(&responses, calls, TextModel::Luna).output_tokens,
        200
    );
    assert_eq!(mock.join().unwrap().len(), 1);
}

#[tokio::test]
async fn truncated_research_reads_candidates_within_remaining_budget() {
    let mut first = truncated_research("AST | cut off");
    first["output"][2] = json!({
        "type": "compaction", "encrypted_content": "this topic only"
    });
    let (endpoint, mock) = mock_responses(vec![first, research()]);
    let (responses, brief, _, calls) = research_area(
        &Client::new(),
        TextModel::Luna.at(&endpoint),
        &HeaderValue::from_static("Bearer fixture"),
        &request(),
        true,
        "AST",
        None,
    )
    .await
    .unwrap();
    let requests = mock.join().unwrap();
    assert_eq!(requests[1]["max_tool_calls"], 2);
    let follow_up = &requests[1]["input"];
    assert_eq!(follow_up[0]["encrypted_content"], "this topic only");
    assert!(follow_up[1]["content"].as_str().unwrap().contains(DOCS));
    assert!(brief.contains("parsed program"));
    assert_eq!(calls, MAX_SEARCH_CALLS);
    assert_eq!(
        sum_usage(&responses, calls, TextModel::Luna).output_tokens,
        400
    );
}

#[tokio::test]
async fn incomplete_research_never_bypasses_filters_or_tool_budget() {
    let mut filtered = truncated_research("AST | parsed program | [1]\n");
    filtered["incomplete_details"]["reason"] = json!("content_filter");
    let mut exhausted = truncated_research("AST | incomplete");
    let extra = exhausted["output"][1].clone();
    exhausted["output"]
        .as_array_mut()
        .unwrap()
        .extend([extra.clone(), extra]);
    for (response, reason) in
        [(filtered, "内容过滤"), (exhausted, "缩小主题范围")]
    {
        let (endpoint, mock) = mock_responses(vec![response]);
        let error = research_area(
            &Client::new(),
            TextModel::Luna.at(&endpoint),
            &HeaderValue::from_static("Bearer fixture"),
            &request(),
            true,
            "AST",
            None,
        )
        .await
        .unwrap_err();
        assert!(error.contains(reason));
        assert_eq!(mock.join().unwrap().len(), 1);
    }
}

#[test]
fn rejects_malformed_entries_and_marks_partial_usage() {
    let sources = research_sources(&research(), true);
    let response = extraction(json!([{"term": "Clang"}]));
    assert_eq!(
        extract_entries(&response, &sources, true, &areas()).unwrap_err(),
        format!("{INVALID_ENTRIES}{FAILURE_NOTE}")
    );
    let mut unexpected = entry("Clang AST", DOCS);
    unexpected["unexpected"] = json!(true);
    assert_eq!(
        extract_entries(
            &extraction(json!([unexpected])),
            &sources,
            true,
            &areas()
        )
        .unwrap_err(),
        format!("{INVALID_ENTRIES}{FAILURE_NOTE}")
    );
    let ungrounded = extraction(json!([entry(
        "Sema",
        "https://clang.llvm.org/invented.html"
    )]));
    assert_eq!(
        extract_entries(&ungrounded, &sources, true, &areas()).unwrap_err(),
        NO_ENTRIES
    );
    let known = sum_usage(&[research(), Value::Null], 2, TextModel::Luna);
    assert!(known.incomplete);
    assert!(known.estimated_usd.is_none());
    assert_eq!(known.web_search_calls, 2);
    assert_eq!(known.input_tokens, 1000);
}

#[tokio::test]
async fn search_without_reading_uses_remaining_calls_to_read_a_source() {
    let mut search = research();
    search["output"].as_array_mut().unwrap().remove(1);
    let mut reading = research_at(DOCS);
    reading["output"].as_array_mut().unwrap().remove(0);
    reading["output"][0]["action"]["type"] = json!("find_in_page");
    let (endpoint, mock) = mock_responses(vec![search, reading]);
    let (responses, _, sources, calls) = research_area(
        &Client::new(),
        TextModel::Luna.at(&endpoint),
        &HeaderValue::from_static("Bearer fixture"),
        &request(),
        true,
        "AST",
        None,
    )
    .await
    .unwrap();
    let requests = mock.join().unwrap();
    assert_eq!(requests[1]["max_tool_calls"], MAX_SEARCH_CALLS - 1);
    let input: Value =
        serde_json::from_str(requests[1]["input"].as_str().unwrap()).unwrap();
    assert_eq!(input["candidate_urls"][0], DOCS);
    assert_eq!(sources[0].url, DOCS);
    assert_eq!(calls, 2);
    assert_eq!(responses.len(), 2);
}

#[test]
fn search_results_without_reading_a_page_are_not_enough() {
    let mut response = research();
    response["output"].as_array_mut().unwrap().remove(1);
    assert!(has_search(&response));
    assert!(!has_reading(&response, true));
}

#[test]
fn extraction_drops_code_entries_and_aliases_without_losing_spoken_concepts() {
    let sources = research_sources(&research(), true);
    let mut ast = entry("abstract syntax tree", DOCS);
    ast["aliases"] = json!(["AST", "--ast-dump", "__ast__", "getAST()"]);
    let response = extraction(json!([
        entry("--help", DOCS),
        entry("-O2", DOCS),
        entry("__attribute__", DOCS),
        entry("LLVM_VERSION_MAJOR", DOCS),
        entry("llvm::Module", DOCS),
        ast,
        entry("TableGen", DOCS),
        entry("C++", DOCS),
    ]));
    let entries = extract_entries(&response, &sources, true, &areas()).unwrap();
    assert_eq!(
        entries
            .iter()
            .map(|entry| entry.term.as_str())
            .collect::<Vec<_>>(),
        ["abstract syntax tree", "TableGen", "C++"]
    );
    assert_eq!(entries[0].aliases, ["AST"]);
    assert_eq!(
        extract_entries(
            &extraction(json!([entry("__attribute__", DOCS)])),
            &sources,
            true,
            &areas()
        )
        .unwrap_err(),
        NO_ENTRIES
    );
}

#[tokio::test]
async fn meeting_learning_does_not_research_code_only_candidates() {
    let detected = json!({
        "status": "completed",
        "output": [message(r#"{"terms":["-O2","__attribute__","get_value"]}"#, json!([]))],
        "usage": usage(100, 0, 20),
    });
    let (endpoint, mock) = mock_responses(vec![detected]);
    let cache = learn_meeting_terms_at(
        &Client::new(),
        TextModel::Luna.at(&endpoint),
        &HeaderValue::from_static("Bearer fixture"),
        "Try -O2 __attribute__ and get_value".into(),
        Vec::new(),
    )
    .await
    .unwrap();
    assert!(cache.entries.is_empty());
    assert_eq!(cache.usage.web_search_calls, 0);
    assert_eq!(mock.join().unwrap().len(), 1);
}

#[test]
fn extraction_keeps_every_valid_entry_without_a_count_cap() {
    let sources = research_sources(&research(), true);
    let input: Vec<_> = (0..150)
        .map(|index| entry(&format!("Term{index}"), DOCS))
        .collect();
    let response = extraction(json!(input));
    assert_eq!(
        extract_entries(&response, &sources, true, &areas())
            .unwrap()
            .len(),
        150
    );
}

#[test]
fn coverage_requires_matching_area_even_when_sources_are_shared() {
    let sources = research_sources(&research(), true);
    let entries = extract_entries(
        &extraction(json!([entry("Clang AST", DOCS)])),
        &sources,
        true,
        &areas(),
    )
    .unwrap();
    let researched = vec![
        AreaResearch {
            area: "AST".into(),
            source_urls: HashSet::from([DOCS.to_owned()]),
        },
        AreaResearch {
            area: "Sema".into(),
            source_urls: HashSet::from([DOCS.to_owned()]),
        },
    ];
    assert_eq!(coverage_gaps(&entries, &researched), ["Sema"]);
}

#[tokio::test]
async fn coverage_gaps_trigger_one_targeted_supplement_round() {
    let (endpoint, mock) = mock_responses(vec![
        plan(),
        research_at(DOCS),
        research_at(OTHER_DOCS),
        research_at(OTHER_DOCS),
        research_at(OTHER_DOCS),
        extraction(json!([entry("Clang AST", DOCS)])),
        extraction(json!([])),
        extraction(json!([])),
        extraction(json!([])),
        research_at(SUPPLEMENT_DOCS),
        research_at(SUPPLEMENT_DOCS),
        research_at(SUPPLEMENT_DOCS),
        extraction(json!([
            entry_for("Sema", "TableGen", SUPPLEMENT_DOCS),
            entry_for("LLVM IR", "LLVM IR", SUPPLEMENT_DOCS),
            entry_for("CodeGen", "CodeGen", SUPPLEMENT_DOCS),
        ])),
    ]);
    let progress = Mutex::new(Vec::new());
    let cache = generate(
        TextModel::Luna.at(&endpoint),
        HeaderValue::from_static("Bearer fixture"),
        &request(),
        |event| progress.lock().unwrap().push(event),
    )
    .await
    .unwrap();
    let requests = mock.join().unwrap();
    assert_eq!(requests.len(), 13);
    for (request, area) in
        requests[9..12].iter().zip(["Sema", "LLVM IR", "CodeGen"])
    {
        let input: Value =
            serde_json::from_str(request["input"].as_str().unwrap()).unwrap();
        assert_eq!(input["coverage_area"], area);
    }
    assert_eq!(cache.entries.len(), 4);
    assert_eq!(cache.entries[0].term, "Clang AST");
    assert_eq!(cache.entries[1].term, "TableGen");
    let input: Value =
        serde_json::from_str(requests[12]["input"].as_str().unwrap()).unwrap();
    assert_eq!(
        input["coverage_areas"],
        json!(["Sema", "LLVM IR", "CodeGen"])
    );
    assert_eq!(
        input["retrieved_urls_by_area"]["Sema"],
        json!([OTHER_DOCS, SUPPLEMENT_DOCS])
    );
    assert!(
        !input["research_brief"]
            .as_str()
            .unwrap()
            .contains("Coverage area: AST")
    );
    assert_eq!(cache.usage.web_search_calls, 14);
    let events = progress.lock().unwrap();
    let completed = events
        .iter()
        .find(|event| {
            event.stage == "supplementing"
                && event.completed == 3
                && event.total == 3
        })
        .unwrap();
    assert_eq!(completed.area.as_deref(), Some("CodeGen"));
}

#[tokio::test]
async fn partial_coverage_after_the_supplement_round_preserves_valid_entries() {
    let (endpoint, mock) = mock_responses(vec![
        plan(),
        research_at(DOCS),
        research_at(OTHER_DOCS),
        research_at(OTHER_DOCS),
        research_at(OTHER_DOCS),
        extraction(json!([entry("Clang AST", DOCS)])),
        extraction(json!([])),
        extraction(json!([])),
        extraction(json!([])),
        research_at(SUPPLEMENT_DOCS),
        research_at(SUPPLEMENT_DOCS),
        research_at(SUPPLEMENT_DOCS),
        extraction(json!([entry("Clang AST", DOCS)])),
    ]);
    let cache = generate(
        TextModel::Luna.at(&endpoint),
        HeaderValue::from_static("Bearer fixture"),
        &request(),
        |_| {},
    )
    .await
    .unwrap();
    assert_eq!(cache.entries.len(), 1);
    assert_eq!(cache.entries[0].term, "Clang AST");
    assert_eq!(mock.join().unwrap().len(), 13);
}

#[tokio::test]
async fn meeting_learning_searches_only_new_spoken_terms_and_keeps_verified_matches()
 {
    let detected = json!({
        "status": "completed",
        "output": [message(r#"{"terms":["PGO","Sema","Not spoken"]}"#, json!([]))],
        "usage": usage(100, 0, 20),
    });
    let (endpoint, mock) = mock_responses(vec![
        detected,
        research_at(DOCS),
        extraction(json!([
            entry_for(MEETING_AREA, "PGO", DOCS),
            entry_for(MEETING_AREA, "Unrelated", DOCS),
        ])),
    ]);
    let cache = learn_meeting_terms_at(
        &Client::new(),
        TextModel::Luna.at(&endpoint),
        &HeaderValue::from_static("Bearer fixture"),
        "We discussed PGO and Sema. Private meeting sentence.".into(),
        vec!["Sema".into()],
    )
    .await
    .unwrap();
    let requests = mock.join().unwrap();
    assert!(
        requests[0]["input"]
            .as_str()
            .unwrap()
            .contains("Private meeting sentence")
    );
    let input = requests[1]["input"].as_str().unwrap();
    assert!(input.contains("PGO"));
    for excluded in ["Sema", "Not spoken", "Private meeting sentence"] {
        assert!(!input.contains(excluded));
    }
    assert_eq!(cache.entries.len(), 1);
    assert_eq!(cache.entries[0].term, "PGO");
    cache.validate_generated().unwrap();
}

#[tokio::test]
#[ignore = "reads public LLVM/Clang documentation without calling OpenAI"]
async fn reads_live_official_document_corpus() {
    let client = Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(25))
        .build()
        .unwrap();
    let urls: Vec<_> = LLVM_CLANG_AREAS
        .iter()
        .flat_map(|(_, urls)| urls.iter().copied())
        .collect();
    let corpus = stream::iter(
        urls.iter()
            .map(|url| crate::knowledge_documents::read(&client, url)),
    )
    .buffered(4)
    .try_collect::<Vec<_>>()
    .await
    .unwrap();
    let batches: usize = corpus.iter().map(|(_, batches)| batches.len()).sum();
    let bytes: usize = corpus
        .iter()
        .flat_map(|(_, batches)| batches)
        .map(String::len)
        .sum();
    eprintln!(
        "Read {} documents into {batches} batches ({bytes} bytes)",
        urls.len()
    );
    for (path, expected) in [
        ("HowToBuildWithPGO.html", "Profile-Guided Optimization"),
        ("LangRef.html", "freeze"),
        ("clang-tidy/index.html", "Clang-Tidy"),
    ] {
        let index = urls.iter().position(|url| url.ends_with(path)).unwrap();
        assert!(corpus[index].1.iter().any(|batch| {
            batch.to_lowercase().contains(&expected.to_lowercase())
        }));
    }
}

#[tokio::test]
async fn official_document_batch_sends_sections_and_accepts_source_backed_terms()
 {
    let (endpoint, mock) = mock_responses(vec![extraction(json!([
        entry("Sema", DOCS),
        entry("Unrelated", OTHER_DOCS),
        entry("Absent despite correct URL", DOCS),
    ]))]);
    let (_, terms) = extract_document_batch(
        &Client::new(),
        TextModel::Luna.at(&endpoint),
        &HeaderValue::from_static("Bearer fixture"),
        "AST",
        DOCS,
        "## Semantic analysis\nSema checks declarations and types.",
    )
    .await
    .unwrap();
    let payload = mock.join().unwrap().pop().unwrap();
    let input: Value =
        serde_json::from_str(payload["input"].as_str().unwrap()).unwrap();
    assert_eq!(input["document_url"], DOCS);
    assert!(
        input["document_sections"]
            .as_str()
            .unwrap()
            .contains("Sema checks declarations")
    );
    assert!(payload.get("tools").is_none());
    assert_eq!(terms.len(), 1);
    assert_eq!(terms[0].term, "Sema");
}

#[test]
fn explicit_reference_outside_llvm_removes_the_automatic_domain_filter() {
    let mut focus_only = request();
    focus_only.domain = "编程".into();
    focus_only.focus = "LLVM / Clang".into();
    assert!(restrict_llvm_sources(&focus_only));
    let mut request = request();
    assert!(restrict_llvm_sources(&request));
    request
        .source_urls
        .push("https://github.com/llvm/llvm-project".into());
    let llvm_only = restrict_llvm_sources(&request);
    assert!(!llvm_only);
    let payload = research_payload(&request, llvm_only, "AST");
    assert!(payload["tools"][0].get("filters").is_none());
    let input: Value =
        serde_json::from_str(payload["input"].as_str().unwrap()).unwrap();
    assert_eq!(
        input["starting_urls"][1],
        "https://github.com/llvm/llvm-project"
    );
}

#[tokio::test]
async fn call_retries_transient_server_error() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let endpoint =
        format!("http://{}/v1/responses", listener.local_addr().unwrap());
    let ok_body = extraction(json!([entry("Sema", DOCS)])).to_string();
    let mock = thread::spawn(move || {
        for (status, body) in [
            ("502 Bad Gateway", r#"{"error":"upstream"}"#.to_string()),
            ("200 OK", ok_body),
        ] {
            let (mut socket, _) = listener.accept().unwrap();
            socket
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            let mut reader = BufReader::new(&mut socket);
            let mut line = String::new();
            let mut length = 0usize;
            loop {
                line.clear();
                assert_ne!(reader.read_line(&mut line).unwrap(), 0);
                if line == "\r\n" {
                    break;
                }
                if let Some((name, value)) = line.split_once(':')
                    && name.eq_ignore_ascii_case("content-length")
                {
                    length = value.trim().parse::<usize>().unwrap();
                }
            }
            let mut bytes = vec![0; length];
            reader.read_exact(&mut bytes).unwrap();
            write!(
                socket,
                "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            )
            .unwrap();
        }
    });
    let (_, terms) = extract_document_batch(
        &Client::new(),
        TextModel::Luna.at(&endpoint),
        &HeaderValue::from_static("Bearer fixture"),
        "AST",
        DOCS,
        "## Semantic analysis\nSema checks declarations and types.",
    )
    .await
    .unwrap();
    mock.join().unwrap();
    assert_eq!(terms.len(), 1);
    assert_eq!(terms[0].term, "Sema");
}

#[test]
fn academic_focus_guides_planning_and_web_research() {
    let academic = KnowledgeRequest {
        domain: "科研".into(),
        focus: "计算机体系结构（ISCA）".into(),
        source_urls: vec![],
    };
    for payload in [
        plan_payload(&academic),
        research_payload(&academic, false, "Memory hierarchy"),
    ] {
        let input: Value =
            serde_json::from_str(payload["input"].as_str().unwrap()).unwrap();
        assert_eq!(input["focus"], academic.focus);
        assert!(
            payload["instructions"]
                .as_str()
                .unwrap()
                .contains("proceedings")
        );
    }
    assert_eq!(plan_payload(&request())["instructions"], PLAN_INSTRUCTIONS);
}

#[test]
fn mixed_focus_keeps_non_llvm_sources_available() {
    let mixed = KnowledgeRequest {
        domain: "编程".into(),
        focus: "Go 并发编程；LLVM / Clang".into(),
        source_urls: vec![],
    };
    assert!(!llvm_clang_preset(&mixed));
    assert!(!restrict_llvm_sources(&mixed));
    let plan = plan_payload(&mixed);
    let input: Value =
        serde_json::from_str(plan["input"].as_str().unwrap()).unwrap();
    assert_eq!(input["focus"], mixed.focus);
}

#[test]
fn research_isolates_each_focus_and_keeps_its_selected_venue() {
    let mut mixed = KnowledgeRequest {
        domain: "科研".into(),
        focus: "体系结构（ISCA）；软件工程（ICSE）".into(),
        source_urls: vec![],
    };
    assert_eq!(
        research_focus(&mixed, "体系结构：缓存层次"),
        "体系结构（ISCA）"
    );
    mixed.domain = "编程".into();
    mixed.focus = "AI Agent 工具调用；C++ 协程".into();
    for (area, focus) in [
        ("AI Agent 工具调用的参数传递", "AI Agent 工具调用"),
        ("协程挂起机制", "协程挂起机制"),
    ] {
        let payload = research_payload(&mixed, false, area);
        let input: Value =
            serde_json::from_str(payload["input"].as_str().unwrap()).unwrap();
        assert_eq!(input["focus"], focus);
        assert_eq!(input["coverage_area"], area);
    }
}

#[test]
fn extraction_keeps_english_names_and_removes_redundant_aliases() {
    let sources = research_sources(&research(), true);
    let mut reversed = entry("翻译单元", DOCS);
    reversed["translation"] = json!("translation unit");
    reversed["example"] = json!("Each translation unit is compiled.");
    reversed["aliases"] = json!(["translation unit", "TU", "tu", " ", "单元"]);
    let mut unclear = entry("循环展开", DOCS);
    unclear["translation"] = json!("循环展开");
    unclear["aliases"] = json!(["loop unrolling", "unroll factor"]);
    let items = extract_entries(
        &extraction(json!([reversed, unclear, entry("TableGen", DOCS)])),
        &sources,
        true,
        &areas(),
    )
    .unwrap();
    assert_eq!(items.len(), 2);
    assert_eq!(items[0].term, "translation unit");
    assert_eq!(items[0].translation, "翻译单元");
    assert_eq!(items[0].aliases, ["TU"]);
    assert_eq!(items[1].term, "TableGen");
}

#[test]
fn supplemental_entries_only_keep_sources_from_their_own_area() {
    let area = AreaResearch {
        area: "AST".into(),
        source_urls: HashSet::from([DOCS.to_owned()]),
    };
    let mut item: KnowledgeEntry =
        serde_json::from_value(entry("AST", OTHER_DOCS)).unwrap();
    item.source_urls.push(DOCS.to_owned());
    assert!(!area.supports(&item));
    let kept = area.retain_sources(item).unwrap();
    assert_eq!(kept.source_urls, [DOCS]);
    let other = serde_json::from_value(entry("Sema", OTHER_DOCS)).unwrap();
    assert!(area.retain_sources(other).is_none());
}
