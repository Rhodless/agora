//! Gemini API, `streamGenerateContent`. <https://ai.google.dev/api/generate-content>

use agora_types::Model;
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
    let mut url = api.url(&["models"]);
    url.set_query(Some("pageSize=1000"));
    let list = api.list(url, "models").await?;
    Ok(list.iter().filter_map(model).collect())
}

fn model(m: &Value) -> Option<Model> {
    let id = m["name"].as_str()?.strip_prefix("models/")?;
    let generates = m["supportedGenerationMethods"].as_array()?.iter().any(|method| method == "generateContent");
    if !generates || !chats(id) {
        return None;
    }
    let (efforts, default) = if m["thinking"] == true { levels::google(id) } else { (&[][..], None) };
    Some(Model {
        id: id.to_owned(),
        name: m["displayName"].as_str().unwrap_or(id).to_owned(),
        description: m["description"].as_str().unwrap_or_default().to_owned(),
        efforts: strings(efforts),
        default_effort: default.map(str::to_owned),
        legacy: ["gemini-1", "gemini-2"].iter().any(|old| id.starts_with(old)),
    })
}

pub(super) async fn ask(api: &Endpoint, q: &Question<'_>, sink: TextSink) -> Result<String, AgentError> {
    let mut url = api.url(&["models", &format!("{}:streamGenerateContent", q.model)]);
    url.set_query(Some("alt=sse"));
    let response = api.post(url, &body(q), q).await?;
    stream::read(response, stream::IDLE, sink, |event, answer| read(api, q, event, answer)).await
}

fn body(q: &Question<'_>) -> Value {
    let mut body = json!({
        "systemInstruction": { "parts": [{ "text": q.system }] },
        "contents": [{ "role": "user", "parts": [{ "text": q.prompt }] }],
    });
    if let Some(effort) = q.effort {
        body["generationConfig"] = json!({ "thinkingConfig": { "thinkingLevel": effort.to_uppercase() } });
    }
    // The open models served by the same API cannot search.
    if q.web && q.model.starts_with("gemini-") {
        body["tools"] = json!([{ "googleSearch": {} }]);
    }
    body
}

fn read(api: &Endpoint, q: &Question<'_>, event: &Value, answer: &mut Answer) -> Result<(), AgentError> {
    if let Some(error) = event.get("error") {
        return Err(api.explain(status_of(error), &error.to_string(), Some(q)));
    }
    if event["promptFeedback"]["blockReason"].is_string() {
        return Err(failed("agent_declined"));
    }
    let candidate = &event["candidates"][0];
    for part in candidate["content"]["parts"].as_array().into_iter().flatten().filter(|part| part["thought"] != true) {
        answer.say(part["text"].as_str().unwrap_or_default());
    }
    for source in candidate["groundingMetadata"]["groundingChunks"].as_array().into_iter().flatten() {
        answer.cite(&source["web"]["title"], &source["web"]["uri"]);
    }
    match candidate["finishReason"].as_str() {
        None => {}
        // Older models say it with every piece: only the end of the stream is the end.
        Some("STOP") => answer.finish(),
        Some("MAX_TOKENS" | "CONTINUATION") => return Err(failed("agent_too_long")),
        Some("SAFETY" | "RECITATION" | "LANGUAGE" | "BLOCKLIST" | "PROHIBITED_CONTENT" | "SPII" | "ESCALATION") => {
            return Err(failed("agent_declined"));
        }
        Some(reason) => {
            tracing::warn!(reason, "the answer stopped early");
            return Err(failed("agent_failed"));
        }
    }
    Ok(())
}
