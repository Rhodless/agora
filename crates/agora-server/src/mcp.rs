//! MCP server: lets Claude Code and other tools ask a question, follow its debate and write the decision down, in the name
//! of the person whose key they send. JSON-RPC over HTTP, without sessions: `guard` already turned everyone else away.

use std::time::Duration;

use agora_store::{Error, ErrorKind, text::fold};
use agora_types::*;
use axum::extract::State;
use axum::http::header::HOST;
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::post;
use axum::{Extension, Json, Router};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use tokio::time::{Instant, sleep};

use crate::App;
use crate::caller::{Caller, is_https};
use crate::error::english;
use crate::export::{day, markdown};

/// Newest first. An unknown version is answered with the newest.
const VERSIONS: [&str; 4] = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
/// Longest wait in one call: clients give up after a minute.
const MAX_WAIT: Duration = Duration::from_secs(50);
const POLL: Duration = Duration::from_millis(500);

const INVALID_REQUEST: i32 = -32600;
const UNKNOWN_METHOD: i32 = -32601;
const INVALID_PARAMS: i32 = -32602;
const INTERNAL_ERROR: i32 = -32603;

pub fn routes() -> Router<App> {
    Router::new().route("/mcp", post(serve))
}

#[derive(Deserialize)]
struct Request {
    jsonrpc: String,
    id: Option<Value>,
    method: String,
    #[serde(default)]
    params: Map<String, Value>,
}

/// A JSON-RPC failure: its code and what happened.
type RpcError = (i32, String);

async fn serve(
    State(app): State<App>,
    Extension(caller): Extension<Caller>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    // Checked by `guard`: the address this tool uses also opens the app.
    let host = headers.get(HOST).and_then(|host| host.to_str().ok()).unwrap_or("localhost");
    let scheme = if is_https(&headers) { "https" } else { "http" };
    let address = format!("{scheme}://{host}");
    let (id, result) = match serde_json::from_value::<Request>(body) {
        // A notification expects no answer.
        Ok(Request { id: None, .. }) => return StatusCode::ACCEPTED.into_response(),
        Ok(Request { id: Some(id), jsonrpc, method, params }) if jsonrpc == "2.0" => {
            (id, answer(Desk { app, address, caller }, &method, params).await)
        }
        _ => (Value::Null, Err((INVALID_REQUEST, "This is not a JSON-RPC 2.0 request.".to_owned()))),
    };
    let reply = match result {
        Ok(result) => json!({ "jsonrpc": "2.0", "id": id, "result": result }),
        Err((code, message)) => {
            json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
        }
    };
    Json(reply).into_response()
}

async fn answer(desk: Desk, method: &str, mut params: Map<String, Value>) -> Result<Value, RpcError> {
    match method {
        "initialize" => desk.initialize(&params).await.map_err(|e| (INTERNAL_ERROR, said(&e))),
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({ "tools": tools() })),
        "tools/call" => {
            let arguments = params.remove("arguments").filter(|a| !a.is_null()).unwrap_or_else(|| json!({}));
            let name = params.get("name").and_then(Value::as_str).unwrap_or_default();
            let (text, is_error) = match desk.call(name, arguments).await {
                Ok(text) => (text, false),
                // Said to the model, which can correct itself.
                Err(Refusal::Arguments(e)) => (format!("Invalid arguments: {e}"), true),
                Err(Refusal::Failed(e)) => (said(&e), true),
                Err(Refusal::UnknownTool) => return Err((INVALID_PARAMS, format!("Unknown tool: {name}"))),
            };
            Ok(json!({ "content": [{ "type": "text", "text": text }], "isError": is_error }))
        }
        _ => Err((UNKNOWN_METHOD, format!("Unknown method: {method}"))),
    }
}

/// The sentence for a failure. Its cause, when it is ours, only goes to the log.
fn said(e: &Error) -> String {
    if e.kind == ErrorKind::Internal {
        tracing::error!(cause = e.cause, "MCP call failed");
    }
    english(&e.note)
}

/* ---------- Tools ---------- */

fn tools() -> Vec<Value> {
    let text = |description: &str| json!({ "type": "string", "description": description });
    let flag = |description: &str| json!({ "type": "boolean", "description": description });
    let question = json!({ "type": ["integer", "string"], "description": "Number of the question: 12 or \"#12\"" });
    let wait = flag("true waits up to 50 seconds for the result. A debate often takes longer");
    let one = json!({ "question": question });
    vec![
        tool(
            "ask",
            "Ask a question",
            Effect::Adds,
            "Creates a question and starts its debate: the models answer without seeing each other, object to each \
             other's answers, then give up what does not hold. It takes a few minutes and uses the person's plans, so only when they asked for it.",
            &["question"],
            json!({
                "question": text("What there is to decide, in one sentence, in the person's language"),
                "context": text("Everything the models need to know, in Markdown: they see nothing else"),
                "wait": wait,
            }),
        ),
        tool(
            "wait_for_result",
            "Wait for the result",
            Effect::Reads,
            "Waits up to 50 seconds for the debate of a question to end, then returns what read_question returns. When it is \
             not over, says so: call it again.",
            &["question"],
            one.clone(),
        ),
        tool(
            "read_question",
            "Read a question",
            Effect::Reads,
            "Returns a question in Markdown: the decision, the result with its options and what the debate changed, the \
             context, and what each model said round by round.",
            &["question"],
            one.clone(),
        ),
        tool(
            "list_questions",
            "List the questions",
            Effect::Reads,
            "Lists the questions, the last changed first, each with the models' answer and the person's decision. State: \
             debating, to decide (the person has yet to) or decided. Search here before asking something that may have \
             been asked already.",
            &[],
            json!({
                "search": text("Only the questions that hold these words, in what was asked, said or decided"),
                "deleted": flag("true looks among the deleted ones instead"),
            }),
        ),
        tool(
            "run_again",
            "Run again",
            Effect::Adds,
            "Starts another debate on a question whose debate is over, with everything said so far and what the person adds. \
             Only when they asked for it.",
            &["question"],
            json!({
                "question": question,
                "text": text("The new fact or the objection, in the person's words"),
                "models": {
                    "type": "array", "items": { "type": "string" },
                    "description": "Names of the models to ask. Everyone by default. With a single one, it answers alone, without a debate",
                },
                "wait": wait,
            }),
        ),
        tool(
            "decide",
            "Write the decision down",
            Effect::Removes,
            "Records what the person decided, in place of an earlier decision. Only with a decision they told you: never \
             choose for them.",
            &["question"],
            json!({
                "question": question,
                "option": { "type": "integer", "minimum": 1, "description": "Number of the option they chose in the last result" },
                "text": text("The decision in their own words. Not needed with an option"),
            }),
        ),
        tool(
            "stop_debate",
            "Stop the debate",
            Effect::Removes,
            "Stops the debate of a question for good. What is already said stays, without a result.",
            &["question"],
            one.clone(),
        ),
        tool(
            "delete_question",
            "Delete a question",
            Effect::Removes,
            "Takes a question out of the list and stops its debate. restore_question brings it back.",
            &["question"],
            one.clone(),
        ),
        tool(
            "restore_question",
            "Restore a question",
            Effect::Adds,
            "Brings a deleted question back to the list.",
            &["question"],
            one,
        ),
    ]
}

/// What a tool does to what is already there. Clients decide from it when to ask for a confirmation.
#[derive(PartialEq)]
enum Effect {
    Reads,
    Adds,
    /// Something the person has goes away.
    Removes,
}

fn tool(name: &str, title: &str, effect: Effect, description: &str, required: &[&str], properties: Value) -> Value {
    json!({
        "name": name,
        "title": title,
        "description": description,
        "inputSchema": { "type": "object", "properties": properties, "required": required },
        "annotations": {
            "readOnlyHint": effect == Effect::Reads,
            "destructiveHint": effect == Effect::Removes,
            // The models it calls run at outside vendors.
            "openWorldHint": matches!(name, "ask" | "run_again"),
        },
    })
}

/// Why a tool did not run to its end.
enum Refusal {
    UnknownTool,
    Arguments(serde_json::Error),
    Failed(Error),
}

impl From<serde_json::Error> for Refusal {
    fn from(e: serde_json::Error) -> Self {
        Self::Arguments(e)
    }
}

impl From<Error> for Refusal {
    fn from(e: Error) -> Self {
        Self::Failed(e)
    }
}

#[derive(Deserialize)]
struct Ask {
    question: String,
    #[serde(default)]
    context: String,
    #[serde(default)]
    wait: bool,
}

#[derive(Deserialize)]
struct Again {
    question: Ref,
    #[serde(default)]
    text: String,
    models: Option<Vec<String>>,
    #[serde(default)]
    wait: bool,
}

#[derive(Deserialize)]
struct Decide {
    question: Ref,
    option: Option<usize>,
    #[serde(default)]
    text: String,
}

#[derive(Deserialize)]
struct List {
    #[serde(default)]
    search: String,
    #[serde(default)]
    deleted: bool,
}

/// Arguments of the tools that only need to know which question.
#[derive(Deserialize)]
struct One {
    question: Ref,
}

/// How a question is designated: `12` or `"#12"`.
#[derive(Deserialize)]
#[serde(untagged, expecting = "a question is designated by its number")]
enum Ref {
    Number(i64),
    Text(String),
}

/// One call: the app, what its links start with, and in whose name it is.
struct Desk {
    app: App,
    address: String,
    caller: Caller,
}

impl Desk {
    async fn initialize(&self, params: &Map<String, Value>) -> Result<Value, Error> {
        let agents = self.app.store.agents().await?;
        let ready: Vec<_> = agents.iter().filter(|a| a.available && !a.deleted).map(|a| a.name.as_str()).collect();
        let ready = if ready.is_empty() { "none for now".to_owned() } else { ready.join(", ") };
        let asked = params.get("protocolVersion").and_then(Value::as_str);
        Ok(json!({
            "protocolVersion": asked.filter(|v| VERSIONS.contains(v)).unwrap_or(VERSIONS[0]),
            "capabilities": { "tools": {} },
            "serverInfo": { "name": "agora", "title": "Agora", "version": env!("CARGO_PKG_VERSION") },
            "instructions": format!(
                "Agora puts a hard question to AI models from rival companies. They answer without seeing each other, object \
                 to each other's answers and give up what does not hold. The person reads their answer, and decides.\n\
                 Models ready to answer: {ready}.\n\
                 A debate takes a few minutes and uses the person's plans: start one only when they ask for it, then call \
                 wait_for_result until it is over. Tell them the answer, what the models gave up and what they still disagree \
                 on, and give the link.\n\
                 Only the person decides. The models run on outside services: never send them confidential data."
            ),
        }))
    }

    async fn call(&self, name: &str, args: Value) -> Result<String, Refusal> {
        let (store, by) = (&self.app.store, self.caller.id());
        Ok(match name {
            "ask" => {
                let Ask { question, context, wait } = serde_json::from_value(args)?;
                let new = NewQuestion { title: question, context, agent_ids: None };
                self.started(self.app.engine.open(new, by).await?.summary.number, wait).await?
            }
            "run_again" => {
                let Again { question, text, models, wait } = serde_json::from_value(args)?;
                let question = self.question(&question).await?.summary;
                let agent_ids = match models {
                    Some(names) => Some(self.agent_ids(&names).await?),
                    None => None,
                };
                self.app.engine.ask(&question.id, &text, agent_ids, by).await?;
                self.started(question.number, wait).await?
            }
            "wait_for_result" => self.wait(self.one(args).await?.summary.number).await?,
            "read_question" => self.show(&self.one(args).await?).await?,
            "list_questions" => {
                let List { search, deleted } = serde_json::from_value(args)?;
                let (found, people) = (store.questions(&search, deleted).await?, store.people().await?);
                Value::from_iter(found.iter().map(|question| self.summary(question, &people))).to_string()
            }
            "decide" => {
                let Decide { question, option, text } = serde_json::from_value(args)?;
                let question = self.question(&question).await?;
                let choice = option.map(|number| choice(&question, number)).transpose()?;
                let decided = store.decide(&question.summary.id, DecisionInput { text, choice }, by).await?;
                self.summary(&decided.summary, &store.people().await?).to_string()
            }
            "stop_debate" => {
                let question = self.one(args).await?;
                let Some(debate) = question.running() else {
                    return Ok("No debate is running on this question.".to_owned());
                };
                self.app.engine.stop(&debate.id, by).await?;
                "Debate stopped.".to_owned()
            }
            "delete_question" => {
                let number = self.one(args).await?.summary.number;
                self.app.delete(&number.to_string(), by).await?;
                format!("Question {number} is deleted. restore_question brings it back.")
            }
            "restore_question" => {
                let question = self.one(args).await?;
                let restored = store.restore_question(&question.summary.id).await?;
                self.summary(&restored.summary, &store.people().await?).to_string()
            }
            _ => return Err(Refusal::UnknownTool),
        })
    }

    async fn one(&self, args: Value) -> Result<Question, Refusal> {
        Ok(self.question(&serde_json::from_value::<One>(args)?.question).await?)
    }

    async fn question(&self, wanted: &Ref) -> Result<Question, Error> {
        match wanted {
            Ref::Number(number) => self.app.store.question(&number.to_string()).await,
            Ref::Text(text) => self.app.store.question(text.trim().trim_start_matches('#')).await,
        }
    }

    async fn agent_ids(&self, names: &[String]) -> Result<Vec<String>, Error> {
        let agents: Vec<_> = self.app.store.agents().await?.into_iter().filter(|a| a.enabled && !a.deleted).collect();
        let find = |name: &String| match agents.iter().find(|agent| fold(&agent.name) == fold(name.trim())) {
            Some(agent) => Ok(agent.id.clone()),
            None => {
                let names: Vec<_> = agents.iter().map(|agent| agent.name.as_str()).collect();
                Err(Error::invalid("model_unknown").with("name", name).with("names", names.join(", ")))
            }
        };
        names.iter().map(find).collect()
    }

    /// What to say once a debate is on its way.
    async fn started(&self, number: i64, wait: bool) -> Result<String, Error> {
        if wait {
            return self.wait(number).await;
        }
        Ok(format!(
            "The debate on question {number} has started: {}. It takes a few minutes. Call wait_for_result with question: \
             {number} to get the result.",
            self.link(number)
        ))
    }

    async fn wait(&self, number: i64) -> Result<String, Error> {
        let end = Instant::now() + MAX_WAIT;
        loop {
            let question = self.app.store.question(&number.to_string()).await?;
            let Some(debate) = question.running() else {
                return self.show(&question).await;
            };
            if Instant::now() >= end {
                return Ok(format!(
                    "The debate is not over: round {} of {}. Call wait_for_result with question: {number} again.",
                    debate.round, debate.rounds
                ));
            }
            sleep(POLL).await;
            if !self.caller.is_here(&self.app).await {
                return Err(Error::new(ErrorKind::Unauthorized, "key_refused"));
            }
        }
    }

    /// The whole question, then why models failed in the last debate: the page itself does not go into that.
    async fn show(&self, question: &Question) -> Result<String, Error> {
        let (agents, people) = (self.app.store.agents().await?, self.app.store.people().await?);
        let page = markdown(question, &agents, &people, Locale::En);
        let mut shown = format!("Link: {}\n\n{page}", self.link(question.summary.number));
        let Some(debate) = question.debates.last() else { return Ok(shown) };
        let name = |id: &str| agents.iter().find(|agent| agent.id == id).map_or("A model", |agent| agent.name.as_str());
        let skipped = debate.skipped.iter().map(|skipped| (name(&skipped.agent_id), &skipped.reason));
        let failed = debate.turns.iter().filter_map(|turn| Some((name(&turn.agent_id), turn.error.as_ref()?)));
        let whole = debate.error.iter().map(|error| ("The debate", error));
        for (who, why) in skipped.chain(failed).chain(whole) {
            shown += &format!("{who}: {}\n", english(why));
        }
        Ok(shown)
    }

    fn summary(&self, question: &QuestionSummary, people: &[Person]) -> Value {
        let state = match question.state {
            QuestionState::Debating => "debating",
            QuestionState::YourTurn => "to decide",
            QuestionState::Decided => "decided",
        };
        let mut summary = json!({
            "number": question.number, "question": question.title, "state": state, "answer": question.answer,
            "decision": question.decision, "updated": day(question.updated_at), "deleted": question.deleted_at.map(day),
            "link": self.link(question.number),
        });
        for (did, id) in [("askedBy", &question.asked_by), ("deletedBy", &question.deleted_by)] {
            if let Some(person) = people.iter().find(|person| Some(&person.id) == id.as_ref()) {
                summary[did] = person.name.as_str().into();
            }
        }
        summary
    }

    fn link(&self, number: i64) -> String {
        format!("{}/q/{number}", self.address)
    }
}

/// The option called `number` in the last result, as `read_question` numbers them.
fn choice(question: &Question, number: usize) -> Result<Choice, Error> {
    let last = question.debates.iter().rev().find(|debate| debate.result.is_some());
    let found = last.and_then(|debate| Some(Choice { debate_id: debate.id.clone(), option: number.checked_sub(1)? }));
    found.ok_or_else(|| Error::not_found("option_not_found"))
}
