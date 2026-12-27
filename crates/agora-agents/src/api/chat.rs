//! Chat Completions, the format every other vendor and local server speaks.

use agora_types::{Model, Vendor};
use serde_json::{Value, json};

use super::{
    Question, chats, failed,
    http::{Endpoint, status_of},
    levels,
    stream::{self, Answer},
    strings,
};
use crate::{AgentError, TextSink};

pub(super) async fn models(api: &Endpoint) -> Result<Vec<Model>, AgentError> {
    let (path, field): (&[&str], _) = match api.vendor {
        // Only the models that write.
        Vendor::Xai => (&["language-models"], "models"),
        // The plain list is public: it would accept any key.
        Vendor::Openrouter => (&["models", "user"], "data"),
        _ => (&["models"], "data"),
    };
    let list = api.list(api.url(path), field).await?;
    // Mistral lists a model once per alias.
    let mut seen: Vec<&str> = Vec::new();
    let mut models = Vec::new();
    for m in &list {
        let Some(id) = m["id"].as_str().filter(|id| !seen.contains(id) && can_chat(m, id)) else { continue };
        seen.push(id);
        seen.extend(m["aliases"].as_array().into_iter().flatten().filter_map(Value::as_str));
        models.push(model(api.vendor, m, id));
    }
    Ok(models)
}

fn can_chat(m: &Value, id: &str) -> bool {
    let lists = |list: &Value, wanted: &str| list.as_array().is_none_or(|list| list.iter().any(|v| v == wanted));
    chats(id)
        && m["capabilities"]["completion_chat"] != false
        && lists(&m["output_modalities"], "text")
        && lists(&m["endpoints"], "/api/v1/chat/completions")
}

fn model(vendor: Vendor, m: &Value, id: &str) -> Model {
    let (efforts, default_effort) = efforts(vendor, m, id);
    Model {
        id: id.to_owned(),
        name: m["name"].as_str().unwrap_or(id).to_owned(),
        description: m["description"].as_str().unwrap_or_default().to_owned(),
        efforts,
        default_effort,
        legacy: m["deprecation"].is_string() || m["expiration_date"].is_string(),
    }
}

fn efforts(vendor: Vendor, m: &Value, id: &str) -> (Vec<String>, Option<String>) {
    let listed = |levels: &Value| -> Vec<String> {
        levels.as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_owned).collect()
    };
    let (levels, default) = match vendor {
        Vendor::Xai => {
            let can = &m["capabilities"];
            return (listed(&can["reasoning_effort"]), can["default_reasoning_effort"].as_str().map(str::to_owned));
        }
        Vendor::Openrouter => {
            let reasoning = &m["reasoning"];
            let mut levels = listed(&reasoning["supported_efforts"]);
            levels.reverse(); // Strongest first in the API.
            // `null` is not the same as absent: it means every level.
            if reasoning.get("supported_efforts").is_some_and(Value::is_null) {
                levels = strings(levels::known(vendor));
            }
            return (levels, reasoning["default_effort"].as_str().map(str::to_owned));
        }
        Vendor::Meta => levels::meta(id),
        Vendor::Mistral if m["capabilities"]["reasoning"] == true => levels::mistral(id),
        _ => (&[][..], None),
    };
    (strings(levels), default.map(str::to_owned))
}

pub(super) async fn ask(api: &Endpoint, q: &Question<'_>, sink: TextSink) -> Result<String, AgentError> {
    let response = api.post(api.url(&["chat", "completions"]), &body(api.vendor, q), q).await?;
    stream::read(response, stream::IDLE, sink, |event, answer| read(api, q, event, answer)).await
}

fn body(vendor: Vendor, q: &Question<'_>) -> Value {
    let mut body = json!({
        "model": q.model,
        "stream": true,
        "messages": [{ "role": "system", "content": q.system }, { "role": "user", "content": q.prompt }],
    });
    if let Some(effort) = q.effort {
        body["reasoning_effort"] = json!(effort);
    }
    // The others only search through APIs of their own.
    if q.web && vendor == Vendor::Openrouter {
        body["tools"] = json!([{ "type": "openrouter:web_search" }]);
    }
    body
}

fn read(api: &Endpoint, q: &Question<'_>, event: &Value, answer: &mut Answer) -> Result<(), AgentError> {
    let choice = &event["choices"][0];
    if let Some(error) = [&event["error"], &choice["error"]].into_iter().find(|error| !error.is_null()) {
        return Err(api.explain(status_of(error), &error.to_string(), Some(q)));
    }
    let delta = &choice["delta"];
    match &delta["content"] {
        Value::String(text) => answer.say(text),
        // Mistral's reasoning models: thoughts and text side by side.
        Value::Array(parts) => {
            for part in parts.iter().filter(|part| part["type"] == "text") {
                answer.say(part["text"].as_str().unwrap_or_default());
            }
        }
        _ => {}
    }
    for note in delta["annotations"].as_array().into_iter().flatten() {
        answer.cite(&note["url_citation"]["title"], &note["url_citation"]["url"]);
    }
    match choice["finish_reason"].as_str() {
        None => {}
        Some("length" | "model_length") => return Err(failed("agent_too_long")),
        Some("content_filter") => return Err(failed("agent_declined")),
        Some("error") => return Err(failed("agent_overloaded")),
        Some(_) => answer.finish(),
    }
    Ok(())
}
