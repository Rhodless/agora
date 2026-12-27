//! Messages API. <https://platform.claude.com/docs/en/api/messages>

use agora_types::Model;
use serde_json::{Value, json};

use super::{
    Question, failed,
    http::{Endpoint, status_of},
    levels,
    stream::{self, Answer},
};
use crate::{AgentError, TextSink};

/// Also keeps the turn short enough for the API not to pause it and wait to be asked to go on.
const MAX_SEARCHES: u8 = 5;

pub(super) async fn models(api: &Endpoint) -> Result<Vec<Model>, AgentError> {
    let mut url = api.url(&["models"]);
    url.set_query(Some("limit=1000"));
    let list = api.list(url, "data").await?;
    let mut lines = Vec::new();
    Ok(list.iter().filter_map(|m| model(m, &mut lines)).collect())
}

/// `lines` holds the families already seen. The newest models come first: the others of a family are older versions.
fn model(m: &Value, lines: &mut Vec<String>) -> Option<Model> {
    let id = m["id"].as_str()?;
    let older = m["line"].as_str().is_some_and(|line| {
        let seen = lines.iter().any(|l| l == line);
        lines.push(line.to_owned());
        seen
    });
    let effort = &m["capabilities"]["effort"];
    let efforts: Vec<String> = levels::known(agora_types::Vendor::Anthropic)
        .iter()
        .filter(|&&level| effort[level]["supported"] == true)
        .map(|&level| level.to_owned())
        .collect();
    Some(Model {
        id: id.to_owned(),
        name: m["display_name"].as_str().unwrap_or(id).to_owned(),
        description: String::new(),
        default_effort: (!efforts.is_empty()).then(|| levels::anthropic_default(id).to_owned()),
        efforts,
        legacy: older || m["lifecycle"] == "deprecated",
    })
}

pub(super) async fn ask(api: &Endpoint, q: &Question<'_>, sink: TextSink) -> Result<String, AgentError> {
    // Free, and the only way to know how long this model may answer, how it thinks and whether it can search.
    let model = api.get(api.url(&["models", q.model]), Some(q)).await?;
    let response = api.post(api.url(&["messages"]), &body(q, &model), q).await?;
    stream::read(response, stream::IDLE, sink, |event, answer| read(api, q, event, answer)).await
}

fn body(q: &Question<'_>, model: &Value) -> Value {
    let can = &model["capabilities"];
    let mut body = json!({
        "model": q.model,
        "max_tokens": model["max_tokens"].as_u64().unwrap_or(64_000),
        "stream": true,
        "system": q.system,
        "messages": [{ "role": "user", "content": q.prompt }],
    });
    if can["thinking"]["types"]["adaptive"]["supported"] == true {
        body["thinking"] = json!({ "type": "adaptive" });
    }
    if let Some(effort) = q.effort {
        body["output_config"] = json!({ "effort": effort });
    }
    if q.web && can["server_tools"]["web_search"]["supported"] == true {
        // The basic version: the only one every model accepts.
        body["tools"] = json!([{ "type": "web_search_20250305", "name": "web_search", "max_uses": MAX_SEARCHES }]);
    }
    body
}

fn read(api: &Endpoint, q: &Question<'_>, event: &Value, answer: &mut Answer) -> Result<(), AgentError> {
    match event["type"].as_str().unwrap_or_default() {
        "content_block_start" if event["content_block"]["type"].as_str().is_some_and(|t| t.contains("tool")) => {
            answer.pause();
        }
        "content_block_delta" => {
            let delta = &event["delta"];
            match delta["type"].as_str() {
                Some("text_delta") => answer.say(delta["text"].as_str().unwrap_or_default()),
                Some("citations_delta") => answer.cite(&delta["citation"]["title"], &delta["citation"]["url"]),
                _ => {}
            }
        }
        "message_delta" => match event["delta"]["stop_reason"].as_str() {
            Some("max_tokens" | "model_context_window_exceeded") => return Err(failed("agent_too_long")),
            Some("refusal") => return Err(failed("agent_declined")),
            Some("pause_turn") => return Err(failed("agent_failed")),
            _ => {}
        },
        "message_stop" => answer.finish(),
        "error" => {
            let error = &event["error"];
            return Err(api.explain(status_of(error), &error.to_string(), Some(q)));
        }
        _ => {}
    }
    Ok(())
}
