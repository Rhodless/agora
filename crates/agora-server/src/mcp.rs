//! MCP server: lets Claude Code and other tools add problems and run debates as the holder of a token.
//!
//! JSON-RPC over HTTP, without sessions. Nothing here touches people or settings.

use std::collections::HashMap;
use std::time::Duration;

use agora_store::{Error, ErrorKind, page, text};
use agora_types::*;
use axum::extract::{FromRequestParts, State};
use axum::http::header::{AUTHORIZATION, WWW_AUTHENTICATE};
use axum::http::request::Parts;
use axum::http::{HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::post;
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use tokio::time::{Instant, sleep};

use crate::App;
use crate::error::{Failure, english};
use crate::extract::{Body, Visit};
use crate::password::digest;

/// Newest first. An unknown version is answered with the newest.
const VERSIONS: [&str; 4] = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
/// Longest wait for the agents in one call: clients give up after a minute.
const MAX_WAIT: Duration = Duration::from_secs(50);
const POLL: Duration = Duration::from_millis(500);

const INVALID_REQUEST: i32 = -32600;
const UNKNOWN_METHOD: i32 = -32601;
const INVALID_PARAMS: i32 = -32602;
const INTERNAL_ERROR: i32 = -32603;

pub fn routes() -> Router<App> {
    Router::new().route("/mcp", post(serve))
}

/// The holder of the token sent with the request. Tokens open nothing but this server.
struct Holder(User);

impl FromRequestParts<App> for Holder {
    type Rejection = Response;

    async fn from_request_parts(parts: &mut Parts, app: &App) -> Result<Self, Response> {
        let header = parts.headers.get(AUTHORIZATION).and_then(|v| v.to_str().ok()).unwrap_or_default();
        let user = match header.split_once(' ') {
            Some((scheme, token)) if scheme.eq_ignore_ascii_case("bearer") => {
                app.store.token_user(&digest(token.trim())).await.map_err(|e| Failure(e).into_response())?
            }
            _ => None,
        };
        user.map(Self).ok_or_else(|| {
            let mut refusal = Failure(Error::new(ErrorKind::Unauthorized, "token_refused")).into_response();
            refusal.headers_mut().insert(WWW_AUTHENTICATE, HeaderValue::from_static("Bearer"));
            refusal
        })
    }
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

async fn serve(State(app): State<App>, Holder(user): Holder, visit: Visit, Body(body): Body<Value>) -> Response {
    let (id, result) = match serde_json::from_value::<Request>(body) {
        // A notification expects no answer.
        Ok(Request { id: None, .. }) => return StatusCode::ACCEPTED.into_response(),
        Ok(Request { id: Some(id), jsonrpc, method, params }) if jsonrpc == "2.0" => {
            (id, answer(app, user, visit.origin, &method, params).await)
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

async fn answer(
    app: App,
    user: User,
    origin: String,
    method: &str,
    mut params: Map<String, Value>,
) -> Result<Value, RpcError> {
    match method {
        "initialize" => initialize(&app, &params).await.map_err(|e| (INTERNAL_ERROR, said(&e))),
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({ "tools": tools() })),
        "tools/call" => {
            let arguments = params.remove("arguments").filter(|a| !a.is_null()).unwrap_or_else(|| json!({}));
            let name = params.get("name").and_then(Value::as_str).unwrap_or_default();
            let (text, is_error) = match call(app, user, origin, name, arguments).await {
                Ok(result) => (result.to_string(), false),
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

async fn initialize(app: &App, params: &Map<String, Value>) -> Result<Value, Error> {
    let settings = app.store.config().await?.settings;
    let agents = app.store.agents().await?;
    let agents: Vec<_> = agents.iter().filter(|a| a.available && !a.deleted).map(|a| format!("@{}", a.name)).collect();
    let agents = if agents.is_empty() { "none for now".to_owned() } else { agents.join(", ") };
    let asked = params.get("protocolVersion").and_then(Value::as_str);
    Ok(json!({
        "protocolVersion": asked.filter(|v| VERSIONS.contains(v)).unwrap_or(VERSIONS[0]),
        "capabilities": { "tools": {} },
        "serverInfo": { "name": "agora", "title": "Agora", "version": env!("CARGO_PKG_VERSION") },
        "instructions": format!(
            "Agora is where the team of the workspace \"{}\" writes down a problem, compares its solutions and decides, \
             with debates between AI agents. Agents who can answer: {agents}.\n\
             Search before creating a problem: it may already exist. A problem is designated by its number. \
             Write in the language of the workspace ({}), short and concrete, and end by giving the link of the page.\n\
             Only start a debate, vote or remove something when the person asks for it. \
             Agents run on outside services: never send them confidential data.",
            settings.workspace_name, settings.locale
        ),
    }))
}

/* ---------- Tools ---------- */

fn tools() -> Vec<Value> {
    let problem =
        json!({ "type": ["string", "integer"], "description": "Number of the problem (12 or \"#12\"), or its id" });
    let text = |description: &str| json!({ "type": "string", "description": description });
    let list = json!({ "type": "array", "items": { "type": "string" } });
    let solution_fields = json!({
        "title": { "type": "string" },
        "summary": text("Markdown"),
        "pros": list,
        "cons": list,
        "compromise": text("What has to be given up for the solution to pass"),
    });
    let problem_fields = json!({
        "title": text("Asks a question, or names what is stuck"),
        "status": text("Name of a status of the workspace. A wrong one is answered with the list"),
        "priority": text("Name of a priority of the workspace. A wrong one is answered with the list"),
        "tags": list,
        "icon": text("One emoji"),
        "owner": { "type": ["string", "null"], "description": "Name or email of a member, \"me\", or null for nobody" },
        "text": text("Context, constraints, what was tried. Markdown: headings, lists, checkboxes, quotes, code"),
    });

    vec![
        tool(
            "list_problems",
            "List problems",
            Effect::Reads,
            "Lists the problems, most recently changed first.",
            &[],
            json!({
                "status": text("Name of a status of the workspace. A wrong one is answered with the list"),
                "archived": { "type": "boolean", "description": "true lists the archived problems instead" },
            }),
        ),
        tool(
            "read_problem",
            "Read a problem",
            Effect::Reads,
            "Returns the whole page of a problem: text, solutions with their votes, decision and latest messages.",
            &["problem"],
            json!({ "problem": problem }),
        ),
        tool(
            "search",
            "Search",
            Effect::Reads,
            "Searches problems with their decision, solutions, messages and the consensus of debates. Do it before creating a problem, to avoid a duplicate.",
            &["query"],
            json!({ "query": { "type": "string" } }),
        ),
        tool(
            "create_problem",
            "Create a problem",
            Effect::Adds,
            "Creates a problem with its text and, if needed, its first solutions.",
            &["title"],
            merge(
                &problem_fields,
                json!({
                    "solutions": { "type": "array", "items": schema(&["title"], solution_fields.clone()) },
                }),
            ),
        ),
        tool(
            "update_problem",
            "Update a problem",
            Effect::Replaces,
            "Changes the properties, the decision or the text of a problem. The text is added at the end of the page, \
             unless text_mode is \"replace\", which erases the previous one.",
            &["problem"],
            merge(
                &problem_fields,
                json!({
                    "problem": problem,
                    "decision": text("Final decision, markdown"),
                    "text_mode": { "type": "string", "enum": ["append", "replace"] },
                }),
            ),
        ),
        tool(
            "add_solution",
            "Add a solution",
            Effect::Adds,
            "Adds a solution to a problem, with its pros, its cons and the compromise it asks for.",
            &["problem", "title"],
            merge(&solution_fields, json!({ "problem": problem })),
        ),
        tool(
            "update_solution",
            "Update a solution",
            Effect::Replaces,
            "Changes a solution. Setting its status to \"chosen\" marks the problem as decided.",
            &["solution"],
            merge(
                &solution_fields,
                json!({
                    "solution": text("Id of the solution, given by read_problem"),
                    "status": { "type": "string", "enum": SolutionStatus::ALL },
                }),
            ),
        ),
        tool(
            "vote",
            "Vote on a solution",
            Effect::Replaces,
            "Votes as the person this key belongs to. Only when they asked for it.",
            &["solution", "value"],
            json!({
                "solution": text("Id of the solution, given by read_problem"),
                "value": {
                    "anyOf": [{ "type": "string", "enum": VoteValue::ALL }, { "type": "null" }],
                    "description": "null takes the vote back",
                },
                "comment": { "type": "string" },
            }),
        ),
        tool(
            "send_message",
            "Write in the conversation",
            Effect::Adds,
            "Writes a message as the person this key belongs to. \"@Name\" of an agent asks for its answer; \"@Agents\" or \
             several agents start a debate, which takes a few minutes and uses the quota of the workspace. \
             \"@Name\" of a member notifies them.",
            &["problem", "text"],
            json!({
                "problem": problem,
                "text": text("Markdown"),
                "thread": text("Id of the root message, to answer in its thread"),
            }),
        ),
        tool(
            "read_conversation",
            "Read the conversation",
            Effect::Reads,
            "Returns the latest messages of a problem, or a whole thread. With wait, waits up to 50 seconds for the agents \
             to finish; when \"busy\" is still true, call it again.",
            &["problem"],
            json!({
                "problem": problem,
                "thread": text("Id of the root message, or the one send_message gave: its thread, and the answer or the \
                                debate it started. With the id of a debate card, gives everything the agents said"),
                "wait": { "type": "boolean" },
                "count": { "type": "integer", "minimum": 1, "maximum": MESSAGE_PAGE, "description": "10 by default" },
            }),
        ),
        tool(
            "adopt_proposal",
            "Adopt a proposal",
            Effect::Adds,
            "Adds to the page a solution proposed by the consensus of a debate, with the votes of the agents.",
            &["debate", "number"],
            json!({
                "debate": text("Id of the debate, given by read_conversation"),
                "number": { "type": "integer", "minimum": 1, "description": "Number of the proposal" },
            }),
        ),
        tool(
            "archive_problem",
            "Archive a problem",
            Effect::Removes,
            "Deletes a problem from the lists and the search, and stops its agents. Nothing is erased: restore_problem \
             brings it back. Only its author or an admin may do it.",
            &["problem"],
            json!({ "problem": problem }),
        ),
        tool(
            "restore_problem",
            "Restore a problem",
            Effect::Adds,
            "Brings an archived problem back.",
            &["problem"],
            json!({ "problem": problem }),
        ),
        tool(
            "delete_solution",
            "Delete a solution",
            Effect::Removes,
            "Deletes a solution with its votes, for good.",
            &["solution"],
            json!({ "solution": text("Id of the solution, given by read_problem") }),
        ),
        tool(
            "delete_message",
            "Delete a message",
            Effect::Removes,
            "Deletes a message for good, and stops the agent or the debate behind it.",
            &["message"],
            json!({ "message": text("Id of the message, given by read_conversation") }),
        ),
        tool(
            "stop_agents",
            "Stop the agents",
            Effect::Removes,
            "Stops every answer, debate and page being written on a problem. What is already written stays.",
            &["problem"],
            json!({ "problem": problem }),
        ),
    ]
}

/// What a tool does to what is already written. Clients decide from it when to ask for a confirmation.
#[derive(PartialEq)]
enum Effect {
    Reads,
    Adds,
    /// The previous version is lost: nothing keeps a history.
    Replaces,
    /// Something people see goes away.
    Removes,
}

fn tool(name: &str, title: &str, effect: Effect, description: &str, required: &[&str], properties: Value) -> Value {
    json!({
        "name": name,
        "title": title,
        "description": description,
        "inputSchema": schema(required, properties),
        "annotations": {
            "readOnlyHint": effect == Effect::Reads,
            "destructiveHint": matches!(effect, Effect::Replaces | Effect::Removes),
            // The agents it calls run at outside vendors.
            "openWorldHint": name == "send_message",
        },
    })
}

fn schema(required: &[&str], properties: Value) -> Value {
    json!({ "type": "object", "properties": properties, "required": required })
}

fn merge(base: &Value, extra: Value) -> Value {
    let mut all = base.clone();
    if let (Value::Object(all), Value::Object(extra)) = (&mut all, extra) {
        all.extend(extra);
    }
    all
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

async fn call(app: App, user: User, origin: String, name: &str, args: Value) -> Result<Value, Refusal> {
    let names = app.store.names().await?;
    let labels = app.store.named_labels().await?;
    let desk = Desk { app, user, origin, names, labels };
    Ok(match name {
        "list_problems" => desk.list_problems(serde_json::from_value(args)?).await,
        "read_problem" => desk.read_problem(serde_json::from_value(args)?).await,
        "search" => desk.search(serde_json::from_value(args)?).await,
        "create_problem" => desk.create_problem(serde_json::from_value(args)?).await,
        "update_problem" => desk.update_problem(serde_json::from_value(args)?).await,
        "add_solution" => desk.add_solution(serde_json::from_value(args)?).await,
        "update_solution" => desk.update_solution(serde_json::from_value(args)?).await,
        "vote" => desk.vote(serde_json::from_value(args)?).await,
        "send_message" => desk.send_message(serde_json::from_value(args)?).await,
        "read_conversation" => desk.read_conversation(serde_json::from_value(args)?).await,
        "adopt_proposal" => desk.adopt_proposal(serde_json::from_value(args)?).await,
        "archive_problem" => desk.archive_problem(serde_json::from_value(args)?).await,
        "restore_problem" => desk.restore_problem(serde_json::from_value(args)?).await,
        "delete_solution" => desk.delete_solution(serde_json::from_value(args)?).await,
        "delete_message" => desk.delete_message(serde_json::from_value(args)?).await,
        "stop_agents" => desk.stop_agents(serde_json::from_value(args)?).await,
        _ => return Err(Refusal::UnknownTool),
    }?)
}

#[derive(Deserialize)]
struct ListProblems {
    status: Option<String>,
    #[serde(default)]
    archived: bool,
}

/// Arguments of the tools that only need to know which problem.
#[derive(Deserialize)]
struct OneProblem {
    problem: Ref,
}

#[derive(Deserialize)]
struct Search {
    query: String,
}

#[derive(Deserialize)]
struct CreateProblem {
    title: String,
    owner: Option<String>,
    #[serde(default)]
    text: String,
    #[serde(default)]
    solutions: Vec<NewSolution>,
    #[serde(flatten)]
    fields: ProblemPatch,
}

#[derive(Deserialize)]
struct UpdateProblem {
    problem: Ref,
    #[serde(default, deserialize_with = "present")]
    owner: Option<Option<String>>,
    #[serde(default)]
    text: String,
    #[serde(default)]
    text_mode: TextMode,
    #[serde(flatten)]
    fields: ProblemPatch,
}

#[derive(Deserialize, Default, PartialEq)]
#[serde(rename_all = "lowercase")]
enum TextMode {
    #[default]
    Append,
    Replace,
}

/// A solution that cannot go without a title.
#[derive(Deserialize)]
struct NewSolution {
    title: String,
    #[serde(flatten)]
    fields: SolutionPatch,
}

impl From<NewSolution> for SolutionPatch {
    fn from(solution: NewSolution) -> Self {
        Self { title: Some(solution.title), ..solution.fields }
    }
}

#[derive(Deserialize)]
struct AddSolution {
    problem: Ref,
    #[serde(flatten)]
    solution: NewSolution,
}

#[derive(Deserialize)]
struct UpdateSolution {
    solution: String,
    #[serde(flatten)]
    fields: SolutionPatch,
}

#[derive(Deserialize)]
struct Vote {
    solution: String,
    #[serde(flatten)]
    vote: VoteInput,
}

#[derive(Deserialize)]
struct SendMessage {
    problem: Ref,
    text: String,
    thread: Option<String>,
}

#[derive(Deserialize)]
struct ReadConversation {
    problem: Ref,
    thread: Option<String>,
    #[serde(default)]
    wait: bool,
    count: Option<usize>,
}

#[derive(Deserialize)]
struct AdoptProposal {
    debate: String,
    number: usize,
}

#[derive(Deserialize)]
struct DeleteSolution {
    solution: String,
}

#[derive(Deserialize)]
struct DeleteMessage {
    message: String,
}

/// How a problem is designated: `12`, `"#12"` or its id.
#[derive(Deserialize)]
#[serde(untagged, expecting = "a problem is designated by its number or its id")]
enum Ref {
    Number(i64),
    Text(String),
}

type Answer = Result<Value, Error>;

/// One call: who makes it, and what is needed to write its answer.
struct Desk {
    app: App,
    user: User,
    /// Address of the app, for links people can open.
    origin: String,
    names: HashMap<String, String>,
    /// With every name filled in.
    labels: Labels,
}

impl Desk {
    async fn list_problems(&self, ListProblems { status, archived }: ListProblems) -> Answer {
        let status = status.map(|s| self.status(&s)).transpose()?;
        let store = &self.app.store;
        let me = &self.user.id;
        let problems = if archived { store.archived_problems(me).await? } else { store.problems(me).await? };
        let wanted = problems.iter().filter(|p| status.as_ref().is_none_or(|s| p.status == *s));
        Ok(wanted
            .map(|p| {
                merge(
                    &self.show_problem(p),
                    json!({
                        "solutions": p.solution_count, "messages": p.message_count, "updated": date(p.updated_at),
                    }),
                )
            })
            .collect())
    }

    async fn read_problem(&self, OneProblem { problem }: OneProblem) -> Answer {
        let problem = self.problem(&problem).await?;
        let id = &problem.summary.id;
        let text = self.app.store.problem_text(id).await?;
        let messages = self.app.store.messages(id, None, 15).await?;
        Ok(merge(
            &self.show_problem(&problem.summary),
            json!({
                "text": text,
                "decision": problem.decision,
                "solutions": problem.solutions.iter().map(|s| self.show_solution(s)).collect::<Vec<_>>(),
                "latest_messages": messages.iter().map(|m| self.show_message(m)).collect::<Vec<_>>(),
            }),
        ))
    }

    async fn search(&self, Search { query }: Search) -> Answer {
        let found = self.app.store.search(&query).await?;
        let problems = self.app.store.problems(&self.user.id).await?;
        let numbers: HashMap<_, _> = problems.iter().map(|p| (p.id.as_str(), p.number)).collect();
        let number = |id: &str| numbers.get(id);
        Ok(json!({
            "problems": found.problems.iter().map(|p| json!({
                "number": number(&p.id), "title": p.title, "status": self.status_name(&p.status), "excerpt": p.excerpt,
            })).collect::<Vec<_>>(),
            "solutions": found.solutions.iter().map(|s| json!({
                "id": s.id, "title": s.title, "status": s.status, "problem": number(&s.problem_id),
            })).collect::<Vec<_>>(),
            "messages": found.messages.iter().map(|m| json!({
                "id": m.id, "author": self.name(&m.author_id), "excerpt": m.excerpt, "problem": number(&m.problem_id), "thread": m.thread_id,
            })).collect::<Vec<_>>(),
        }))
    }

    async fn create_problem(&self, input: CreateProblem) -> Answer {
        let owner_id = match input.owner {
            Some(name) => Some(Some(self.member(&name).await?)),
            None => None,
        };
        let fields = ProblemPatch { title: Some(input.title), owner_id, ..self.by_id(input.fields)? };
        let page = (!input.text.trim().is_empty()).then(|| body(Vec::new(), &input.text, 0));
        let solutions = input.solutions.into_iter().map(SolutionPatch::from).collect();
        // In one go: after a refusal, the model corrects itself and calls again.
        let problem = self.app.store.create_whole_problem(&self.user.id, fields, page, solutions).await?;
        Ok(json!({ "created": self.show_problem(&problem.summary), "solutions": problem.solutions.len() }))
    }

    async fn update_problem(&self, input: UpdateProblem) -> Answer {
        let mut problem = self.problem(&input.problem).await?;
        let owner_id = match input.owner {
            Some(Some(name)) => Some(Some(self.member(&name).await?)),
            nobody_or_absent => nobody_or_absent,
        };
        let patch = ProblemPatch { owner_id, ..self.by_id(input.fields)? };
        if patch != ProblemPatch::default() {
            problem = self.app.store.patch_problem(&problem.summary.id, &self.user.id, patch).await?;
        }
        self.write(&problem, &input.text, &input.text_mode).await?;
        Ok(json!({ "updated": self.show_problem(&problem.summary) }))
    }

    async fn add_solution(&self, AddSolution { problem, solution }: AddSolution) -> Answer {
        let problem = self.problem(&problem).await?.summary;
        let author = Actor { kind: ActorKind::User, id: self.user.id.clone() };
        let solution = self.app.store.create_solution(&problem.id, author, solution.into()).await?;
        Ok(json!({ "added": self.show_solution(&solution), "link": self.link(&problem) }))
    }

    async fn update_solution(&self, UpdateSolution { solution, fields }: UpdateSolution) -> Answer {
        let solution = self.app.store.patch_solution(&solution, fields).await?;
        Ok(json!({ "updated": self.show_solution(&solution) }))
    }

    async fn vote(&self, Vote { solution, vote }: Vote) -> Answer {
        let value = vote.value;
        self.app.store.vote(&solution, &self.user.id, vote).await?;
        Ok(json!({ "vote": value }))
    }

    async fn send_message(&self, SendMessage { problem, text, thread }: SendMessage) -> Answer {
        let problem = self.problem(&problem).await?.summary;
        let agents: Vec<_> = self.app.store.agents().await?.into_iter().filter(|a| !a.deleted).collect();
        let users = self.members().await?;
        let people: Vec<_> = agents
            .iter()
            .map(|a| (a.id.clone(), a.name.clone()))
            .chain(users.into_iter().map(|u| (u.id, u.name)))
            .collect();
        let text = text::with_mentions(&text, &people);
        let called = text::mention_ids(&text);
        let all = called.iter().any(|id| id == ALL_AGENTS);
        let asked: Vec<_> =
            agents.iter().filter(|a| a.available && (all || called.contains(&a.id))).map(|a| &a.name).collect();

        let input = NewMessage { text, thread_id: thread.clone() };
        let message = self.app.store.post_message(&problem.id, &self.user.id, input).await?;
        self.app.engine.dispatch(&message).await;

        let mut answer = json!({ "sent": message.id });
        if !asked.is_empty() {
            let thread = thread.as_ref().unwrap_or(&message.id);
            let what = if asked.len() > 1 { "the consensus" } else { "the answer" };
            answer["next"] = format!(
                "Call read_conversation with problem: {}, thread: \"{thread}\" and wait: true to get {what}.",
                problem.number
            )
            .into();
            answer["asked"] = json!(asked);
        }
        Ok(answer)
    }

    async fn read_conversation(&self, input: ReadConversation) -> Answer {
        let problem = self.problem(&input.problem).await?.summary;
        let thread = input.thread.as_deref();
        let count = input.count.unwrap_or(10).clamp(1, MESSAGE_PAGE);
        let mut messages = self.messages(&problem.id, thread, count).await?;
        if input.wait {
            self.wait(&problem.id).await?;
            messages = self.messages(&problem.id, thread, count).await?;
        }
        Ok(json!({
            "busy": self.is_busy(&problem.id).await?,
            "messages": messages.iter().map(|m| self.show_message(m)).collect::<Vec<_>>(),
        }))
    }

    async fn adopt_proposal(&self, AdoptProposal { debate, number }: AdoptProposal) -> Answer {
        let index = number.checked_sub(1).ok_or_else(|| Error::not_found("proposal_not_found"))?;
        let solution = self.app.store.adopt_proposal(&debate, index).await?;
        Ok(json!({ "added": self.show_solution(&solution) }))
    }

    async fn archive_problem(&self, OneProblem { problem }: OneProblem) -> Answer {
        let problem = self.problem(&problem).await?.summary;
        self.app.store.archive_problem(&problem.id, &self.user).await?;
        self.app.engine.stop_problem(&problem.id).await?;
        Ok(json!({ "archived": self.show_problem(&problem) }))
    }

    async fn restore_problem(&self, OneProblem { problem }: OneProblem) -> Answer {
        let id = self.problem(&problem).await?.summary.id;
        let problem = self.app.store.restore_problem(&id, &self.user).await?;
        Ok(json!({ "restored": self.show_problem(&problem.summary) }))
    }

    async fn delete_solution(&self, DeleteSolution { solution }: DeleteSolution) -> Answer {
        self.app.store.delete_solution(&solution, &self.user).await?;
        Ok(json!({ "deleted": solution }))
    }

    async fn delete_message(&self, DeleteMessage { message }: DeleteMessage) -> Answer {
        self.app.store.delete_message(&message, &self.user).await?;
        self.app.engine.stop(&message);
        Ok(json!({ "deleted": message }))
    }

    async fn stop_agents(&self, OneProblem { problem }: OneProblem) -> Answer {
        let problem = self.problem(&problem).await?.summary;
        self.app.engine.stop_problem(&problem.id).await?;
        Ok(json!({ "stopped": self.show_problem(&problem) }))
    }

    /* ---------- Steps ---------- */

    async fn problem(&self, wanted: &Ref) -> Result<ProblemDetail, Error> {
        let store = &self.app.store;
        let number = match wanted {
            Ref::Number(number) => Some(*number),
            Ref::Text(text) => text.trim().trim_start_matches('#').parse().ok(),
        };
        match (number, wanted) {
            (Some(number), _) => store.problem_by_number(number, &self.user.id).await,
            (None, Ref::Text(id)) => store.problem(id.trim(), &self.user.id).await,
            (None, Ref::Number(_)) => Err(Error::not_found("problem_not_found")),
        }
    }

    /// The status and the priority may be given by name.
    fn by_id(&self, fields: ProblemPatch) -> Result<ProblemPatch, Error> {
        let status = fields.status.map(|s| self.status(&s)).transpose()?;
        let priority = fields.priority.map(|p| self.priority(&p)).transpose()?;
        Ok(ProblemPatch { status, priority, ..fields })
    }

    fn status(&self, wanted: &str) -> Result<String, Error> {
        find_label(wanted, "status_unknown", self.labels.statuses.iter().map(|s| (&s.id, &s.name)))
    }

    fn priority(&self, wanted: &str) -> Result<String, Error> {
        find_label(wanted, "priority_unknown", self.labels.priorities.iter().map(|p| (&p.id, &p.name)))
    }

    async fn members(&self) -> Result<Vec<User>, Error> {
        let users = self.app.store.users().await?;
        Ok(users.into_iter().filter(|u| u.status == UserStatus::Active).collect())
    }

    /// Id of the member called `name`: full name, first name, email, or "me".
    async fn member(&self, name: &str) -> Result<String, Error> {
        let wanted = name.trim().to_lowercase();
        if wanted == "me" {
            return Ok(self.user.id.clone());
        }
        let called = |known: &str| known.to_lowercase() == wanted;
        let mut found = self.members().await?;
        found.retain(|u| {
            called(&u.name) || u.name.split(' ').next().is_some_and(called) || u.email.as_deref().is_some_and(called)
        });
        match found.as_slice() {
            [user] => Ok(user.id.clone()),
            [] => Err(Error::invalid("member_unknown").with("name", name)),
            _ => Err(Error::invalid("member_ambiguous").with("name", name)),
        }
    }

    /// Writes `markdown` at the end of the page, or in its place.
    async fn write(&self, problem: &ProblemDetail, markdown: &str, mode: &TextMode) -> Result<(), Error> {
        if markdown.trim().is_empty() {
            return Ok(());
        }
        let before = problem.body["content"].as_array().filter(|_| *mode == TextMode::Append);
        let update = body(before.cloned().unwrap_or_default(), markdown, problem.body_version);
        self.app.store.save_body(&problem.summary.id, update).await?;
        Ok(())
    }

    /// The answer to a message, or the debate it started, is next to it and not in its thread: it comes along.
    async fn messages(&self, problem_id: &str, thread: Option<&str>, count: usize) -> Result<Vec<Message>, Error> {
        let store = &self.app.store;
        let Some(root_id) = thread else { return store.messages(problem_id, None, count).await };
        let Thread { root, replies } = store.thread(root_id).await?;
        if root.problem_id != problem_id {
            return Err(Error::not_found("thread_not_found"));
        }
        // ponytail: an answer older than the latest page is left out. Ask the store for it by `reply_to` if that hurts.
        let mut answers = store.messages(problem_id, None, MESSAGE_PAGE).await?;
        answers.retain(|m| m.reply_to.as_ref() == Some(&root.id));
        let mut messages: Vec<_> = std::iter::once(root).chain(replies).chain(answers).collect();
        messages.sort_by_key(|m| m.created_at);
        Ok(messages)
    }

    /// Anywhere in the problem: the card of a debate is not in the thread of the message that started it.
    async fn is_busy(&self, problem_id: &str) -> Result<bool, Error> {
        Ok(!self.app.store.running_messages(problem_id).await?.is_empty())
    }

    async fn wait(&self, problem_id: &str) -> Result<(), Error> {
        let end = Instant::now() + MAX_WAIT;
        while Instant::now() < end && self.is_busy(problem_id).await? {
            sleep(POLL).await;
        }
        Ok(())
    }

    /* ---------- What the model reads ---------- */

    fn name(&self, id: &str) -> &str {
        if id == ALL_AGENTS {
            return "Agents";
        }
        self.names.get(id).map_or("unknown", String::as_str)
    }

    fn status_name(&self, id: &str) -> Option<&str> {
        self.labels.statuses.iter().find(|s| s.id == id)?.name.as_deref()
    }

    fn priority_name(&self, id: &str) -> Option<&str> {
        self.labels.priorities.iter().find(|p| p.id == id)?.name.as_deref()
    }

    fn link(&self, problem: &ProblemSummary) -> String {
        format!("{}/p/{}", self.origin, problem.id)
    }

    fn show_problem(&self, p: &ProblemSummary) -> Value {
        let mut shown = json!({
            "number": p.number, "title": p.title, "status": self.status_name(&p.status),
            "priority": self.priority_name(&p.priority), "tags": p.tags,
            "owner": p.owner_id.as_deref().map(|id| self.name(id)), "link": self.link(p),
        });
        if let Some(at) = p.archived_at {
            shown["archived"] = date(at).into();
        }
        shown
    }

    fn show_solution(&self, s: &Solution) -> Value {
        let votes = s.votes.iter().map(|v| {
            let comment = if v.comment.is_empty() { String::new() } else { format!(", {}", v.comment) };
            format!("{}: {}{comment}", self.name(&v.voter_id), v.value)
        });
        json!({
            "id": s.id, "title": s.title, "status": s.status, "author": self.name(&s.author_id), "summary": s.summary,
            "pros": s.pros, "cons": s.cons, "compromise": s.compromise, "votes": votes.collect::<Vec<_>>(),
        })
    }

    fn show_message(&self, m: &Message) -> Value {
        let mut shown = json!({ "id": m.id, "author": self.name(&m.author_id), "date": date(m.created_at) });
        if m.status != MessageStatus::Done {
            shown["status"] = json!(m.status);
        }
        if let Some(error) = &m.error {
            shown["error"] = english(error).into();
        }
        if let Some(round) = m.round {
            shown["round"] = round.into();
        }
        if let Some(thread) = &m.thread {
            shown["replies"] = thread.count.into();
        }
        match &m.debate {
            Some(debate) => shown["debate"] = self.show_debate(debate),
            None if m.deleted => shown["text"] = "(deleted message)".into(),
            None => shown["text"] = text::plain(&m.text, &self.names).into(),
        }
        shown
    }

    fn show_debate(&self, d: &Debate) -> Value {
        json!({
            "id": d.id, "status": d.status, "round": d.round, "rounds": d.rounds,
            "agents": d.agent_ids.iter().map(|id| self.name(id)).collect::<Vec<_>>(),
            "error": d.error.as_ref().map(english),
            "consensus": d.consensus.as_ref().map(|c| json!({
                "outcome": c.outcome, "headline": c.headline, "text": text::plain(&c.text, &self.names),
                "disagreements": c.disagreements,
                "proposals": c.proposals.iter().zip(1..).map(|(p, number)| self.show_proposal(p, number)).collect::<Vec<_>>(),
            })),
        })
    }

    fn show_proposal(&self, p: &Proposal, number: usize) -> Value {
        json!({
            "number": number, "title": p.title, "summary": p.summary, "pros": p.pros, "cons": p.cons, "compromise": p.compromise,
            "votes": p.votes.iter().map(|v| format!("{}: {}", self.name(&v.agent_id), v.value)).collect::<Vec<_>>(),
            "adopted": p.adopted_id.is_some(),
        })
    }
}

/// Id of the label called `wanted`: its id or its name, in any case.
fn find_label<'a>(
    wanted: &str,
    code: &str,
    labels: impl Iterator<Item = (&'a String, &'a Option<String>)> + Clone,
) -> Result<String, Error> {
    let same = |known: &str| text::fold(known) == text::fold(wanted.trim());
    let names = labels.clone().filter_map(|(_, name)| name.as_deref());
    // A name wins over an id: someone may have called a new status like an old id.
    let found = labels.clone().find(|(_, name)| name.as_deref().is_some_and(same));
    match found.or_else(|| labels.clone().find(|(id, _)| same(id))) {
        Some((id, _)) => Ok(id.clone()),
        None => Err(Error::invalid(code).with("name", wanted).with("names", names.collect::<Vec<_>>().join(", "))),
    }
}

/// The page made of the blocks of `before`, then of `markdown`.
fn body(before: Vec<Value>, markdown: &str, body_version: i64) -> BodyUpdate {
    let mut content = before;
    content.extend(page::from_markdown(markdown));
    let body_text = page::plain_text(&content);
    BodyUpdate { body: json!({ "type": "doc", "content": content }), body_text, body_version }
}

/// `2026-01-31 09:05 UTC`.
fn date(at: Millis) -> String {
    let Ok(t) = time::OffsetDateTime::from_unix_timestamp(at.div_euclid(1000)) else { return String::new() };
    format!("{}-{:02}-{:02} {:02}:{:02} UTC", t.year(), u8::from(t.month()), t.day(), t.hour(), t.minute())
}
