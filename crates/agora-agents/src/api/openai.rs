//! Responses API. <https://developers.openai.com/api/reference/resources/responses/methods/create>

use agora_types::Model;
use serde_json::{Value, json};

use super::{
    Question, chats, failed,
    http::{Endpoint, status_of},
    stream::{self, Answer},
};
use crate::{AgentError, TextSink};

pub(super) async fn models(api: &Endpoint) -> Result<Vec<Model>, AgentError> {
    let list = api.list(api.url(&["models"]), "data").await?;
    Ok(list.iter().filter_map(model).collect())
}

fn model(m: &Value) -> Option<Model> {
    let id = m["id"].as_str().filter(|id| answers(id))?;
    Some(Model {
        id: id.to_owned(),
        name: id.to_owned(),
        description: String::new(),
        efforts: Vec::new(),
        default_effort: None,
        legacy: m["shutdown_date"].is_string() || dated(id),
    })
}

/// The list gives no hint of what a model does.
fn answers(id: &str) -> bool {
    let reasoner = id.strip_prefix('o').is_some_and(|rest| rest.starts_with(|c: char| c.is_ascii_digit()));
    chats(id) && (reasoner || id.starts_with("gpt-") || id.starts_with("chat"))
}

/// `gpt-5.4-2026-03-05` is a frozen copy of `gpt-5.4`.
fn dated(id: &str) -> bool {
    let mut parts = id.rsplit('-').map(|part| part.parse::<u16>().ok());
    matches!((parts.next(), parts.next(), parts.next()), (Some(Some(1..=31)), Some(Some(1..=12)), Some(Some(2020..))))
}

pub(super) async fn ask(api: &Endpoint, q: &Question<'_>, sink: TextSink) -> Result<String, AgentError> {
    let response = api.post(api.url(&["responses"]), &body(q), q).await?;
    let mut aside = false;
    stream::read(response, stream::IDLE, sink, |event, answer| read(api, q, event, answer, &mut aside)).await
}

fn body(q: &Question<'_>) -> Value {
    let mut body = json!({
        "model": q.model,
        "instructions": q.system,
        "input": q.prompt,
        "stream": true,
        // Kept 30 days by default.
        "store": false,
    });
    if let Some(effort) = q.effort {
        body["reasoning"] = json!({ "effort": effort });
    }
    if q.web && can_search(q.model) {
        body["tools"] = json!([{ "type": "web_search" }]);
    }
    body
}

/// `gpt-5` and later. The API refuses the tool for the others.
fn can_search(id: &str) -> bool {
    let version = id.strip_prefix("gpt-").and_then(|rest| rest.split(['.', '-']).next());
    version.and_then(|major| major.parse::<u32>().ok()) >= Some(5)
}

/// `aside`: the model is saying what it is about to do, which is not the answer.
fn read(
    api: &Endpoint,
    q: &Question<'_>,
    event: &Value,
    answer: &mut Answer,
    aside: &mut bool,
) -> Result<(), AgentError> {
    match event["type"].as_str().unwrap_or_default() {
        "response.output_item.added" if event["item"]["type"] == "message" => {
            *aside = event["item"]["phase"] == "commentary";
            answer.pause();
        }
        "response.output_text.delta" | "response.refusal.delta" if !*aside => {
            answer.say(event["delta"].as_str().unwrap_or_default());
        }
        "response.output_text.annotation.added" if !*aside => {
            answer.cite(&event["annotation"]["title"], &event["annotation"]["url"]);
        }
        "response.completed" => answer.finish(),
        "response.incomplete" => {
            return Err(match event["response"]["incomplete_details"]["reason"].as_str() {
                Some("max_output_tokens") => failed("agent_too_long"),
                Some("content_filter") => failed("agent_declined"),
                _ => failed("agent_failed"),
            });
        }
        "response.failed" => {
            let error = &event["response"]["error"];
            return Err(api.explain(status_of(error), &error.to_string(), Some(q)));
        }
        "error" => {
            let error = event.get("error").unwrap_or(event);
            return Err(api.explain(status_of(error), &error.to_string(), Some(q)));
        }
        _ => {}
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_models_that_answer_are_kept() {
        for id in ["gpt-6.3-astra", "gpt-4.1", "o3", "o4-mini", "chat-latest", "gpt-oss-120b"] {
            assert!(answers(id), "{id}");
        }
        for id in [
            "omni-moderation-latest",
            "text-embedding-3-small",
            "gpt-image-2.6-flare",
            "gpt-realtime-2.1",
            "gpt-live-1.2",
            "whisper-1",
            "gpt-4o-mini-tts",
            "davinci-002",
        ] {
            assert!(!answers(id), "{id}");
        }
        assert!(can_search("gpt-6.2-sol") && can_search("gpt-5") && !can_search("gpt-4.1") && !can_search("o3"));
        assert!(dated("gpt-5.4-2026-03-05") && !dated("gpt-5.4-mini") && !dated("gpt-6-luna"));
    }
}
