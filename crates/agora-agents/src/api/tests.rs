//! The real backends against a local server that answers as each vendor documents it.

use serde_json::{Value, json};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
    sync::mpsc,
};
use wiremock::{
    Mock, MockServer, ResponseTemplate,
    matchers::{header, method, path, query_param},
};

use super::*;

const KEY: &str = "sk-test";

fn target(server: &MockServer) -> Target {
    Target { base_url: Some(server.uri()), key: Some(KEY.into()) }
}

fn question(model: Option<&str>, effort: Option<&str>) -> Ask {
    Ask {
        system: "Be brief.".into(),
        prompt: "2+2?".into(),
        model: model.map(str::to_owned),
        effort: effort.map(str::to_owned),
        timeout_s: 10,
        web: true,
    }
}

async fn on_get(server: &MockServer, at: &str, status: u16, body: Value) {
    let reply = ResponseTemplate::new(status).set_body_json(body);
    Mock::given(method("GET")).and(path(at)).respond_with(reply).mount(server).await;
}

async fn on_post(server: &MockServer, at: &str, events: &[Value]) {
    let stream: String = events.iter().map(|event| format!("data: {event}\n\n")).collect();
    let reply = ResponseTemplate::new(200).set_body_raw(stream, "text/event-stream");
    Mock::given(method("POST")).and(path(at)).respond_with(reply).mount(server).await;
}

/// The answer, or the code of the error. Checks that the pieces add up to it.
async fn ask(vendor: Vendor, target: &Target, ask: &Ask) -> Result<String, String> {
    let (sink, mut pieces) = mpsc::unbounded_channel();
    let answer = backend(vendor).ask(target, ask, sink, CancellationToken::new()).await.map_err(|e| e.to_string());
    if let Ok(text) = &answer {
        let mut heard = String::new();
        while let Ok(piece) = pieces.try_recv() {
            heard.push_str(&piece);
        }
        assert_eq!(&heard, text);
    }
    answer
}

/// Body of the last request.
async fn sent(server: &MockServer) -> Value {
    server.received_requests().await.unwrap().last().unwrap().body_json().unwrap()
}

fn ids(status: &ProviderStatus) -> Vec<&str> {
    status.models.iter().map(|m| m.id.as_str()).collect()
}

fn claude(id: &str, line: &str, levels: &[&str]) -> Value {
    let effort: serde_json::Map<String, Value> =
        levels.iter().map(|&level| (level.to_owned(), json!({ "supported": true }))).collect();
    json!({
        "type": "model", "id": id, "display_name": id.to_uppercase(), "line": line, "lifecycle": "active", "max_tokens": 128_000,
        "capabilities": {
            "effort": effort,
            "thinking": { "types": { "adaptive": { "supported": !levels.is_empty() } } },
            "server_tools": { "web_search": { "supported": true } },
        },
    })
}

#[tokio::test]
async fn anthropic_lists_its_models() {
    let server = MockServer::start().await;
    let models = [
        claude("claude-opus-5-6", "opus", &["low", "medium", "high", "xhigh", "max"]),
        claude("claude-opus-4-6", "opus", &["low", "medium", "high", "max"]),
        claude("claude-haiku-4-5", "haiku", &[]),
    ];
    Mock::given(path("/v1/models"))
        .and(query_param("limit", "1000"))
        .and(header("x-api-key", KEY))
        .and(header("anthropic-version", "2026-10-21"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "data": models })))
        .mount(&server)
        .await;

    let status = backend(Vendor::Anthropic).status(&target(&server)).await;
    assert_eq!(status.state, ProviderState::Ok);
    assert_eq!(status.default_model.as_deref(), Some("claude-opus-5-6"));
    let [opus, older, haiku] = &status.models[..] else { panic!("three models") };
    assert_eq!((opus.legacy, older.legacy, haiku.legacy), (false, true, false));
    assert_eq!(opus.default_effort.as_deref(), Some("medium"));
    assert_eq!(older.efforts, ["low", "medium", "high", "max"]);
    assert_eq!((haiku.efforts.len(), &haiku.default_effort), (0, &None));
}

#[tokio::test]
async fn anthropic_answers() {
    let server = MockServer::start().await;
    on_get(&server, "/v1/models/claude-opus-5-6", 200, claude("claude-opus-5-6", "opus", &["high"])).await;
    let text = |text: &str| json!({ "type": "content_block_delta", "delta": { "type": "text_delta", "text": text } });
    let source = json!({ "type": "web_search_result_location", "title": "Sums", "url": "https://sums.org/" });
    on_post(
        &server,
        "/v1/messages",
        &[
            json!({ "type": "message_start", "message": {} }),
            json!({ "type": "content_block_delta", "delta": { "type": "thinking_delta", "thinking": "secret" } }),
            text("Let me check."),
            json!({ "type": "content_block_start", "content_block": { "type": "server_tool_use", "name": "web_search" } }),
            json!({ "type": "ping" }),
            json!({ "type": "content_block_start", "content_block": { "type": "text", "text": "" } }),
            text("It is "),
            json!({ "type": "content_block_start", "content_block": { "type": "text", "text": "" } }),
            json!({ "type": "content_block_delta", "delta": { "type": "citations_delta", "citation": source } }),
            text("4."),
            json!({ "type": "message_delta", "delta": { "stop_reason": "end_turn" } }),
            json!({ "type": "message_stop" }),
        ],
    )
    .await;

    let answer = ask(Vendor::Anthropic, &target(&server), &question(Some("claude-opus-5-6"), Some("high"))).await;
    assert_eq!(answer.unwrap(), "Let me check.\n\nIt is 4.\n\n- [Sums](<https://sums.org/>)");
    let body = sent(&server).await;
    assert_eq!(body["system"], "Be brief.");
    assert_eq!(body["max_tokens"], 128_000);
    assert_eq!(body["thinking"], json!({ "type": "adaptive" }));
    assert_eq!(body["output_config"], json!({ "effort": "high" }));
    assert_eq!(body["tools"][0]["type"], "web_search_20250305");
}

#[tokio::test]
async fn anthropic_failures_during_the_answer() {
    let stop = |reason: &str| json!({ "type": "message_delta", "delta": { "stop_reason": reason } });
    let half = json!({ "type": "content_block_delta", "delta": { "type": "text_delta", "text": "Half" } });
    let overloaded = json!({ "type": "error", "error": { "type": "overloaded_error", "message": "Overloaded" } });
    for (last, code) in [
        (stop("max_tokens"), "agent_too_long"),
        (stop("refusal"), "agent_declined"),
        (overloaded, "agent_overloaded"),
        (json!({ "type": "ping" }), "agent_failed"), // The stream ends without `message_stop`.
    ] {
        let server = MockServer::start().await;
        on_get(&server, "/v1/models/m", 200, claude("m", "opus", &[])).await;
        on_post(&server, "/v1/messages", &[half.clone(), last]).await;
        assert_eq!(ask(Vendor::Anthropic, &target(&server), &question(Some("m"), None)).await, Err(code.into()));
        assert!(sent(&server).await.get("thinking").is_none(), "this model cannot think");
    }
}

#[tokio::test]
async fn openai_lists_and_answers() {
    let server = MockServer::start().await;
    let models = ["gpt-6.3-astra", "gpt-image-2.6-flare", "gpt-5.4-2026-03-05", "text-embedding-3-small"];
    let data: Vec<Value> = models.iter().map(|id| json!({ "id": id, "shutdown_date": null })).collect();
    on_get(&server, "/v1/models", 200, json!({ "data": data })).await;
    let item =
        |phase: &str| json!({ "type": "response.output_item.added", "item": { "type": "message", "phase": phase } });
    let text = |text: &str| json!({ "type": "response.output_text.delta", "delta": text });
    let source = json!({ "type": "url_citation", "title": "Sums", "url": "https://sums.org/" });
    on_post(
        &server,
        "/v1/responses",
        &[
            item("commentary"),
            text("I will look."),
            item("final_answer"),
            text("It is 4"),
            text(" ([sums](https://sums.org/))."),
            json!({ "type": "response.output_text.annotation.added", "annotation": source }),
            json!({ "type": "response.completed", "response": { "status": "completed" } }),
        ],
    )
    .await;

    let status = backend(Vendor::Openai).status(&target(&server)).await;
    assert_eq!(ids(&status), ["gpt-6.3-astra", "gpt-5.4-2026-03-05"]);
    assert!(!status.models[0].legacy && status.models[1].legacy);
    assert_eq!(status.models[0].efforts, ["low", "medium", "high", "xhigh", "max"]);

    // Without a model, the provider's default answers.
    let answer = ask(Vendor::Openai, &target(&server), &question(None, Some("max"))).await;
    assert_eq!(answer.unwrap(), "It is 4 ([sums](https://sums.org/)).");
    assert_eq!(
        sent(&server).await,
        json!({
            "model": "gpt-6.3-astra", "instructions": "Be brief.", "input": "2+2?", "stream": true, "store": false,
            "reasoning": { "effort": "max" }, "tools": [{ "type": "web_search" }],
        })
    );
}

#[tokio::test]
async fn openai_failures_during_the_answer() {
    let failed = |error: Value| json!({ "type": "response.failed", "response": { "error": error } });
    let incomplete = |reason: &str| json!({ "type": "response.incomplete", "response": { "incomplete_details": { "reason": reason } } });
    for (event, code) in [
        (failed(json!({ "code": "rate_limit_exceeded", "message": "slow down" })), "agent_limited"),
        (failed(json!({ "code": "server_error", "message": "oops" })), "agent_overloaded"),
        (failed(json!({ "code": "bio_policy", "message": "no" })), "agent_declined"),
        (incomplete("max_output_tokens"), "agent_too_long"),
        (incomplete("content_filter"), "agent_declined"),
        (json!({ "type": "error", "code": "invalid_api_key_error", "message": "bad api key" }), "agent_signed_out"),
    ] {
        let server = MockServer::start().await;
        on_post(&server, "/v1/responses", &[event]).await;
        assert_eq!(ask(Vendor::Openai, &target(&server), &question(Some("gpt-6-luna"), None)).await, Err(code.into()));
    }
}

#[tokio::test]
async fn google_lists_and_answers() {
    let server = MockServer::start().await;
    let model = |id: &str, does: &str| json!({ "name": format!("models/{id}"), "displayName": id.to_uppercase(), "description": "d", "supportedGenerationMethods": [does], "thinking": true });
    let models = json!({ "models": [
        model("gemini-2.5-pro", "generateContent"), model("gemini-helium", "generateContent"),
        model("gemini-embedding-2", "embedContent"), model("gemini-nano-banana-3", "generateContent"),
    ] });
    Mock::given(path("/v1beta/models"))
        .and(header("x-goog-api-key", KEY))
        .respond_with(ResponseTemplate::new(200).set_body_json(models))
        .mount(&server)
        .await;
    let piece = |text: &str| json!({ "candidates": [{ "content": { "parts": [{ "text": "hidden", "thought": true }, { "text": text }] }, "finishReason": "STOP" }] });
    let mut last = piece("4.");
    last["candidates"][0]["groundingMetadata"] =
        json!({ "groundingChunks": [{ "web": { "uri": "https://sums.org/", "title": "Sums" } }] });
    on_post(&server, "/v1beta/models/gemini-helium:streamGenerateContent", &[piece("It is "), last]).await;

    let status = backend(Vendor::Google).status(&target(&server)).await;
    assert_eq!(ids(&status), ["gemini-2.5-pro", "gemini-helium"]);
    assert_eq!(status.default_model.as_deref(), Some("gemini-helium"));
    assert!(status.models[0].efforts.is_empty() && status.models[0].legacy);

    let answer = ask(Vendor::Google, &target(&server), &question(Some("gemini-helium"), Some("xhigh"))).await;
    assert_eq!(answer.unwrap(), "It is 4.\n\n- [Sums](<https://sums.org/>)");
    let body = sent(&server).await;
    assert_eq!(body["generationConfig"]["thinkingConfig"]["thinkingLevel"], "XHIGH");
    assert_eq!(body["systemInstruction"]["parts"][0]["text"], "Be brief.");
    assert_eq!(body["tools"], json!([{ "googleSearch": {} }]));
    let requests = server.received_requests().await.unwrap();
    assert!(requests.iter().all(|r| !r.url.as_str().contains(KEY)), "the key stays out of addresses");
}

#[tokio::test]
async fn google_failures_during_the_answer() {
    for (event, code) in [
        (json!({ "promptFeedback": { "blockReason": "SAFETY" } }), "agent_declined"),
        (json!({ "candidates": [{ "finishReason": "MAX_TOKENS" }] }), "agent_too_long"),
        (json!({ "candidates": [{ "finishReason": "MALFORMED_RESPONSE" }] }), "agent_failed"),
        (json!({ "error": { "code": 503, "message": "overloaded", "status": "UNAVAILABLE" } }), "agent_overloaded"),
    ] {
        let server = MockServer::start().await;
        on_post(&server, "/v1beta/models/g:streamGenerateContent", &[event]).await;
        assert_eq!(ask(Vendor::Google, &target(&server), &question(Some("g"), None)).await, Err(code.into()));
    }
}

#[tokio::test]
async fn each_compatible_vendor_lists_models_its_own_way() {
    let everything = ["none", "low", "medium", "high"];
    for (vendor, at, list, expected, efforts, default) in [
        (
            Vendor::Xai,
            "/v1/language-models",
            json!({ "models": [
                { "id": "grok-4.7", "output_modalities": ["text"], "capabilities": { "reasoning_effort": everything, "default_reasoning_effort": "high" } },
                { "id": "grok-4.20-multi-agent", "output_modalities": ["text"] },
            ] }),
            vec!["grok-4.7"],
            everything.to_vec(),
            Some("high"),
        ),
        (
            Vendor::Mistral,
            "/v1/models",
            json!({ "data": [
                { "id": "mistral-large-4-0", "aliases": ["mistral-large-latest"], "capabilities": { "completion_chat": true, "reasoning": true } },
                { "id": "mistral-large-latest", "aliases": ["mistral-large-4-0"], "capabilities": { "completion_chat": true, "reasoning": true } },
                { "id": "mistral-classifier", "capabilities": { "completion_chat": false } },
            ] }),
            vec!["mistral-large-4-0"],
            vec!["low", "medium", "high"],
            Some("high"),
        ),
        (
            Vendor::Openrouter,
            "/v1/models/user",
            json!({ "data": [
                { "id": "a/b", "name": "B", "endpoints": ["/api/v1/chat/completions"], "reasoning": { "supported_efforts": ["high", "low"], "default_effort": "low" } },
                { "id": "a/c", "name": "C", "endpoints": ["/api/v1/responses"] },
            ] }),
            vec!["a/b"],
            vec!["low", "high"],
            Some("low"),
        ),
        (
            Vendor::Meta,
            "/v1/models",
            json!({ "data": [{ "id": "muse-spark-1.2" }, { "id": "muse-video-2.0" }] }),
            vec!["muse-spark-1.2"],
            vec!["minimal", "low", "medium", "high", "xhigh"],
            Some("high"),
        ),
        (
            Vendor::Custom,
            "/v1/models",
            json!({ "data": [{ "id": "llama3:8b" }, { "id": "nomic-embed-text" }] }),
            vec!["llama3:8b"],
            vec![],
            None,
        ),
    ] {
        let server = MockServer::start().await;
        on_get(&server, at, 200, list).await;
        let status = backend(vendor).status(&target(&server)).await;
        assert_eq!(ids(&status), expected, "{vendor}");
        assert_eq!(status.models[0].efforts, efforts, "{vendor}");
        assert_eq!(status.models[0].default_effort.as_deref(), default, "{vendor}");
        assert_eq!(status.default_model.as_deref(), Some(expected[0]), "{vendor}");
    }
}

#[tokio::test]
async fn compatible_servers_answer() {
    let server = MockServer::start().await;
    let delta = |content: Value| json!({ "choices": [{ "delta": { "content": content }, "finish_reason": null }] });
    on_post(
        &server,
        "/v1/chat/completions",
        &[
            json!({ "choices": [{ "delta": { "role": "assistant", "content": null, "reasoning": "hidden" } }] }),
            delta(json!([{ "type": "thinking", "thinking": [{ "type": "text", "text": "hidden" }] }])),
            delta(json!([{ "type": "text", "text": "It is " }])),
            delta(json!("4.")),
            json!({ "choices": [{ "delta": {}, "finish_reason": "stop" }] }),
            json!({ "choices": [], "usage": { "total_tokens": 9 } }),
        ],
    )
    .await;

    let ask_it = question(Some("m"), Some("low"));
    // A local server needs no key.
    let open = Target { base_url: Some(format!("{}/v1/", server.uri())), key: None };
    assert_eq!(ask(Vendor::Custom, &open, &ask_it).await.unwrap(), "It is 4.");
    let request = server.received_requests().await.unwrap().pop().unwrap();
    assert!(!request.headers.contains_key("authorization"));
    let body: Value = request.body_json().unwrap();
    assert_eq!(body["reasoning_effort"], "low");
    assert_eq!(body["messages"][0], json!({ "role": "system", "content": "Be brief." }));
    assert!(body.get("tools").is_none());

    assert_eq!(ask(Vendor::Openrouter, &target(&server), &ask_it).await.unwrap(), "It is 4.");
    let request = server.received_requests().await.unwrap().pop().unwrap();
    assert_eq!(request.headers["authorization"], "Bearer sk-test");
    assert_eq!(request.body_json::<Value>().unwrap()["tools"][0]["type"], "openrouter:web_search");
}

#[tokio::test]
async fn compatible_failures_during_the_answer() {
    for (event, code) in [
        (json!({ "error": { "code": 429, "message": "slow down" }, "choices": [] }), "agent_limited"),
        (
            json!({ "choices": [{ "error": { "code": 502, "message": "down" }, "finish_reason": "error" }] }),
            "agent_overloaded",
        ),
        (json!({ "choices": [{ "delta": { "content": "Half" }, "finish_reason": "length" }] }), "agent_too_long"),
        (json!({ "choices": [{ "delta": {}, "finish_reason": "content_filter" }] }), "agent_declined"),
        (json!({ "choices": [{ "delta": { "content": " \n" }, "finish_reason": "stop" }] }), "agent_empty"),
    ] {
        let server = MockServer::start().await;
        on_post(&server, "/v1/chat/completions", &[event]).await;
        assert_eq!(ask(Vendor::Custom, &target(&server), &question(Some("m"), None)).await, Err(code.into()));
    }
}

#[tokio::test]
async fn a_model_kept_off_the_web_gets_no_search() {
    let server = MockServer::start().await;
    let search = |model: &str, web: bool| Ask { web, ..question(Some(model), None) };
    for (vendor, model) in [
        (Vendor::Anthropic, "claude-opus-5-6"),
        (Vendor::Openai, "gpt-6.3-astra"),
        (Vendor::Google, "gemini-helium"),
        (Vendor::Openrouter, "auto"),
    ] {
        on_get(&server, &format!("/v1/models/{model}"), 200, claude(model, "", &[])).await;
        for web in [true, false] {
            // Nobody answers, which does not matter here.
            ask(vendor, &target(&server), &search(model, web)).await.unwrap_err();
            assert_eq!(sent(&server).await["tools"].is_array(), web, "{vendor}");
        }
    }
}

#[tokio::test]
async fn a_provider_that_does_not_answer_says_why() {
    for (http, body, state, code) in [
        (401, json!({ "error": { "message": "bad key sk-test" } }), ProviderState::SignedOut, "agent_signed_out"),
        (403, json!({}), ProviderState::SignedOut, "agent_signed_out"),
        (429, json!({}), ProviderState::Limited, "agent_limited"),
        (500, json!({}), ProviderState::Unreachable, "agent_overloaded"),
        (200, json!({ "hello": "not this API" }), ProviderState::Unreachable, "agent_unreachable"),
    ] {
        let server = MockServer::start().await;
        on_get(&server, "/v1/models", http, body).await;
        let status = backend(Vendor::Mistral).status(&target(&server)).await;
        assert_eq!(status.state, state, "{http}");
        assert_eq!(status.detail.as_ref().map_or("", |note| &note.code), code);
        assert!(!serde_json::to_string(&status).unwrap().contains(KEY));
    }

    let state = async |vendor: Vendor, base_url: Option<&str>, key: Option<&str>| {
        let target = Target { base_url: base_url.map(str::to_owned), key: key.map(str::to_owned) };
        let status = backend(vendor).status(&target).await;
        (status.state, status.detail.unwrap().code)
    };
    for (http, body) in [(200, json!({ "hello": "not this API" })), (404, json!({}))] {
        let server = MockServer::start().await;
        on_get(&server, "/v1/models", http, body).await;
        let status = backend(Vendor::Custom).status(&target(&server)).await;
        assert_eq!(
            (status.state, status.detail.unwrap().code),
            (ProviderState::Unreachable, "agent_wrong_address".into())
        );
    }
    let nobody = Some("http://127.0.0.1:9");
    assert_eq!(state(Vendor::Custom, nobody, None).await, (ProviderState::Unreachable, "agent_no_answer".into()));
    let openai = state(Vendor::Openai, nobody, Some("a-key")).await;
    assert_eq!(openai, (ProviderState::Unreachable, "agent_unreachable".into()), "nobody can correct its address");
    assert_eq!(state(Vendor::Custom, None, None).await, (ProviderState::Unreachable, "agent_bad_address".into()));
    assert_eq!(state(Vendor::Openai, nobody, None).await, (ProviderState::SignedOut, "agent_signed_out".into()));
    assert_eq!(
        state(Vendor::Openai, nobody, Some("a\nb")).await,
        (ProviderState::SignedOut, "agent_signed_out".into())
    );
}

#[tokio::test]
async fn a_key_does_not_follow_a_redirect() {
    let (server, elsewhere) = (MockServer::start().await, MockServer::start().await);
    let reply = ResponseTemplate::new(307).insert_header("location", format!("{}/v1/models", elsewhere.uri()));
    Mock::given(method("GET")).respond_with(reply).mount(&server).await;
    let status = backend(Vendor::Anthropic).status(&target(&server)).await;
    assert_eq!(status.state, ProviderState::Unreachable);
    assert!(elsewhere.received_requests().await.unwrap().is_empty());
}

/// A server that never answers. Finishes once the client has hung up.
async fn silent_server() -> (Target, tokio::task::JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base_url = Some(format!("http://{}", listener.local_addr().unwrap()));
    let server = tokio::spawn(async move {
        let (mut socket, _) = listener.accept().await.unwrap();
        socket.write_all(b"HTTP/1.1 200 OK\r\n\r\ndata: {}\n\n").await.unwrap();
        while socket.read(&mut [0; 4096]).await.is_ok_and(|n| n > 0) {}
    });
    (Target { base_url, key: None }, server)
}

#[tokio::test]
async fn stopping_and_running_late_close_the_connection() {
    let slow = Ask { timeout_s: 1, ..question(Some("m"), None) };
    let (target, server) = silent_server().await;
    assert_eq!(ask(Vendor::Custom, &target, &slow).await, Err("agent_timeout".into()));
    timeout(Duration::from_secs(5), server).await.expect("closed").unwrap();

    let (target, server) = silent_server().await;
    let cancel = CancellationToken::new();
    let stop = cancel.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(100)).await;
        stop.cancel();
    });
    let patient = question(Some("m"), None);
    let stopped = backend(Vendor::Custom).ask(&target, &patient, mpsc::unbounded_channel().0, cancel).await;
    assert!(matches!(stopped, Err(AgentError::Stopped)));
    timeout(Duration::from_secs(5), server).await.expect("closed").unwrap();
}
