//! What an outside tool does over MCP, with the key of one person.

mod common;

use agora_types::*;
use common::*;
use reqwest::Method;
use serde_json::{Value, json};

/// An outside tool holding someone's token.
struct Tool {
    person: Person,
    secret: String,
}

impl Tool {
    async fn of(person: &Person) -> Self {
        let created: Value = person.post("/tokens", json!({ "name": "Claude Code" })).await;
        Self { person: person.clone(), secret: created["secret"].as_str().unwrap().to_owned() }
    }

    async fn rpc(&self, method: &str, params: Value) -> Value {
        let request = json!({ "jsonrpc": "2.0", "id": 7, "method": method, "params": params });
        let response =
            self.person.request(Method::POST, "/mcp").bearer_auth(&self.secret).json(&request).send().await.unwrap();
        let answer: Value = response.json().await.unwrap();
        assert_eq!(answer["id"], 7);
        answer
    }

    /// What the tool says, and whether it is an error.
    async fn say(&self, name: &str, arguments: Value) -> (String, bool) {
        let answer = self.rpc("tools/call", json!({ "name": name, "arguments": arguments })).await;
        let result = &answer["result"];
        (result["content"][0]["text"].as_str().unwrap().to_owned(), result["isError"] == true)
    }

    async fn call(&self, name: &str, arguments: Value) -> Value {
        let (text, failed) = self.say(name, arguments).await;
        assert!(!failed, "{name}: {text}");
        serde_json::from_str(&text).unwrap()
    }
}

#[tokio::test]
async fn mcp_follows_the_protocol() {
    let server = Server::new().await;
    let ada = server.solo().await;
    let tool = Tool::of(&ada).await;

    let hello = tool.rpc("initialize", json!({ "protocolVersion": "2025-06-18" })).await;
    assert_eq!(hello["result"]["protocolVersion"], "2025-06-18");
    assert!(hello["result"]["instructions"].as_str().unwrap().contains("Acme"));
    let hello = tool.rpc("initialize", json!({ "protocolVersion": "1999-01-01" })).await;
    assert_eq!(hello["result"]["protocolVersion"], "2025-11-25");
    assert_eq!(tool.rpc("ping", json!({})).await["result"], json!({}));
    assert_eq!(tool.rpc("resources/list", json!({})).await["error"]["code"], -32601);
    assert_eq!(tool.rpc("tools/call", json!({ "name": "nope" })).await["error"]["code"], -32602);

    let post = |body: Value| ada.request(Method::POST, "/mcp").bearer_auth(&tool.secret).json(&body).send();
    let silent = post(json!({ "jsonrpc": "2.0", "method": "notifications/initialized" })).await.unwrap();
    assert_eq!(silent.status(), 202);
    let invalid: Value = post(json!([1])).await.unwrap().json().await.unwrap();
    assert_eq!(invalid["error"]["code"], -32600);
    let listen = ada.request(Method::GET, "/mcp").bearer_auth(&tool.secret).send().await.unwrap();
    assert_eq!(listen.status(), 405);

    // Everything listed runs, and refuses arguments that miss what its schema requires.
    let list = tool.rpc("tools/list", json!({})).await;
    let tools = list["result"]["tools"].as_array().unwrap();
    assert_eq!(tools.len(), 16);
    for listed in tools {
        let answer = tool.rpc("tools/call", json!({ "name": listed["name"], "arguments": {} })).await;
        let requires = !listed["inputSchema"]["required"].as_array().unwrap().is_empty();
        assert_eq!(answer["result"]["isError"], requires, "{answer}");
    }

    // Clients ask before a tool that replaces or removes what is written, or that reaches outside.
    let hinted = |hint: &str| -> Vec<&str> {
        tools.iter().filter(|t| t["annotations"][hint] == true).filter_map(|t| t["name"].as_str()).collect()
    };
    let replaces = ["update_problem", "update_solution", "vote"];
    let removes = ["archive_problem", "delete_solution", "delete_message", "stop_agents"];
    assert_eq!(hinted("destructiveHint"), [&replaces[..], &removes[..]].concat());
    assert_eq!(hinted("openWorldHint"), ["send_message"]);
}

#[tokio::test]
async fn a_tool_writes_a_problem_and_its_solutions() {
    let server = Server::new().await;
    let ada = server.solo().await;
    let tool = Tool::of(&ada).await;
    let created = tool
        .call(
            "create_problem",
            json!({
                "title": "Where do we host?", "priority": "high", "tags": ["infra"], "owner": "ada",
                "text": "# Context\n\n- [x] budget\n- [ ] **region**",
                "solutions": [{ "title": "Our own servers", "pros": ["control"], "cons": ["work"] }],
            }),
        )
        .await;
    assert_eq!(created["created"]["owner"], "Ada Owner");
    let number = created["created"]["number"].as_i64().unwrap();
    let id = created["created"]["link"].as_str().unwrap().strip_prefix(&format!("{}/p/", server.url)).unwrap();
    let page: ProblemDetail = ada.get(&format!("/problems/{id}")).await;
    assert_eq!(page.body["content"][1]["type"], "taskList");

    let change =
        json!({ "problem": format!("#{number}"), "owner": null, "text": "Added later.", "status": "to_decide" });
    let updated = tool.call("update_problem", change).await;
    assert_eq!(updated["updated"]["owner"], Value::Null);
    assert_eq!(updated["updated"]["status"], "To decide");
    let added = tool.call("add_solution", json!({ "problem": number, "title": "A cloud" })).await;
    let solution = &added["added"]["id"];
    tool.call("vote", json!({ "solution": solution, "value": "approve", "comment": "cheap" })).await;
    let (_, forgotten) = tool.say("vote", json!({ "solution": solution })).await;
    assert!(forgotten, "a forgotten value must not take the vote back");
    tool.call("update_solution", json!({ "solution": solution, "status": "chosen" })).await;

    let read = tool.call("read_problem", json!({ "problem": id })).await;
    assert_eq!(read["text"], "Context\nbudget\nregion\nAdded later.");
    assert_eq!(read["status"], "Decided");
    assert_eq!(read["solutions"][1]["votes"], json!(["Ada Owner: approve, cheap"]));
    tool.call("update_problem", json!({ "problem": number, "text": "Fresh.", "text_mode": "replace" })).await;
    assert_eq!(tool.call("read_problem", json!({ "problem": number })).await["text"], "Fresh.");

    assert_eq!(tool.call("search", json!({ "query": "cloud" })).await["solutions"][0]["problem"], number);
    assert_eq!(tool.call("list_problems", json!({ "status": "DECIDED" })).await[0]["solutions"], 2);
    assert_eq!(tool.call("list_problems", json!({ "status": "open" })).await, json!([]));

    let (text, failed) = tool.say("read_problem", json!({ "problem": 99 })).await;
    assert!(failed && text.contains("does not exist"), "{text}");
    let (text, failed) = tool.say("update_problem", json!({ "problem": number, "owner": "Zoe" })).await;
    assert!(failed && text.contains("Zoe"), "{text}");
    let (text, failed) = tool.say("update_problem", json!({ "problem": number, "status": "maybe" })).await;
    assert!(failed && text.contains("To decide, Decided"), "the error lists what is accepted: {text}");
}

#[tokio::test]
async fn a_refused_problem_leaves_nothing_behind() {
    let server = Server::new().await;
    let ada = server.solo().await;
    let tool = Tool::of(&ada).await;
    let create = |second: Value| {
        let solutions = json!([{ "title": "Good" }, second]);
        tool.say("create_problem", json!({ "title": "Twice", "text": "Context.", "solutions": solutions }))
    };
    for refused in [json!({ "title": " " }), json!({ "title": "Long", "pros": vec!["x"; 31] })] {
        assert!(create(refused).await.1);
        assert_eq!(tool.call("list_problems", json!({})).await, json!([]));
    }
    let (created, failed) = create(json!({ "title": "Better" })).await;
    assert!(!failed, "{created}");
    let created: Value = serde_json::from_str(&created).unwrap();
    assert_eq!((&created["created"]["number"], &created["solutions"]), (&json!(1), &json!(2)));
}

#[tokio::test]
async fn a_tool_asks_an_agent_and_waits_for_its_answer() {
    let server = Server::new().await;
    let ada = server.solo().await;
    let models = Models::new(|_| Answer::Say("Paris, **of course**.".into())).await;
    ada.hire(&models, ["Alpha"]).await;
    let tool = Tool::of(&ada).await;
    let problem = ada.problem("Where do we host?").await.summary;

    let sent = tool.call("send_message", json!({ "problem": problem.number, "text": "@alpha where?" })).await;
    assert_eq!(sent["asked"], json!(["Alpha"]));
    let asked = json!({ "problem": problem.number, "thread": sent["sent"], "wait": true });
    let read = tool.call("read_conversation", asked).await;
    assert_eq!(read["messages"][1]["text"], "Paris, of course.", "the answer comes with the message that asked for it");
    let read = tool.call("read_conversation", json!({ "problem": problem.number, "wait": true })).await;
    assert_eq!(read["busy"], false);
    assert_eq!(read["messages"][0]["text"], "@Alpha where?");
    assert_eq!(read["messages"][1]["author"], "Alpha");
    assert_eq!(read["messages"][1]["text"], "Paris, of course.");

    let other = ada.problem("Another").await.summary.number;
    let elsewhere = json!({ "problem": other, "thread": sent["sent"] });
    assert!(tool.say("read_conversation", elsewhere).await.1, "a thread is read from its own problem");
}

#[tokio::test]
async fn a_tool_has_a_problem_debated_and_adopts_the_outcome() {
    let models = Models::new(|call| {
        Answer::Say(if call.asks_for_consensus() { consensus(&["Alpha", "Beta"]) } else { opinion(&call.model) })
    })
    .await;
    let server = Server::new().await;
    let ada = server.solo().await;
    ada.hire(&models, ["Alpha", "Beta"]).await;
    let _: Settings = ada.patch("/settings", json!({ "debateRounds": 1 })).await;
    let tool = Tool::of(&ada).await;
    let problem = ada.problem("Which database?").await.summary;

    let question = json!({ "problem": problem.number, "text": "@Agents SQLite or Postgres?" });
    let sent = tool.call("send_message", question).await;
    assert_eq!(sent["asked"], json!(["Alpha", "Beta"]));
    assert!(sent["next"].as_str().unwrap().contains(sent["sent"].as_str().unwrap()), "{sent}");
    let thread = json!({ "problem": problem.number, "thread": sent["sent"], "wait": true });
    let read = tool.call("read_conversation", thread).await;
    assert_eq!(read["messages"].as_array().unwrap().len(), 2, "the question and the debate it started");
    assert_eq!(read["messages"][1]["debate"]["consensus"]["headline"], "Keep SQLite.");
    let read = tool.call("read_conversation", json!({ "problem": problem.number, "wait": true })).await;
    assert_eq!(read["busy"], false);
    let debate = &read["messages"].as_array().unwrap().last().unwrap()["debate"];
    assert_eq!(debate["consensus"]["headline"], "Keep SQLite.");
    tool.call("adopt_proposal", json!({ "debate": debate["id"], "number": 1 })).await;
    let page: ProblemDetail = ada.get(&format!("/problems/{}", problem.id)).await;
    assert_eq!(page.solutions.iter().map(|s| s.title.as_str()).collect::<Vec<_>>(), ["Keep SQLite"]);
    let shown = tool.call("read_problem", json!({ "problem": problem.number })).await;
    assert_eq!(shown["solutions"][0]["author"], "Agents");

    // Nobody manages to write the next one: the tool learns it, instead of reading a disagreement.
    models.now(|_| Answer::Say("Sorry.".into()));
    tool.call("send_message", json!({ "problem": problem.number, "text": "@Agents and backups?" })).await;
    let read = tool.call("read_conversation", json!({ "problem": problem.number, "wait": true })).await;
    let debate = &read["messages"].as_array().unwrap().last().unwrap()["debate"];
    assert!(debate["error"].as_str().unwrap().starts_with("No agent managed to write the consensus."), "{debate}");
}

#[tokio::test]
async fn a_tool_uses_the_words_of_the_workspace() {
    let server = Server::new().await;
    let ada = server.solo().await;
    let tool = Tool::of(&ada).await;
    let _: Settings = ada.patch("/settings", json!({ "locale": "fr" })).await;
    let _: Status = ada.patch("/statuses/open", json!({ "name": "À trier" })).await;
    let _: Status =
        ada.post("/statuses", json!({ "name": "En ligne", "kind": "decided", "color": "green", "icon": "" })).await;

    // By name, whatever the case and the accents, or by id.
    let input = json!({ "title": "Où héberger ?", "status": "a trier", "priority": "URGENT" });
    let created = &tool.call("create_problem", input).await["created"];
    assert_eq!((&created["status"], &created["priority"]), (&json!("À trier"), &json!("Urgente")));
    let number = &created["number"];
    let change = json!({ "problem": number, "status": "en LIGNE", "priority": "haute" });
    let updated = &tool.call("update_problem", change).await["updated"];
    assert_eq!((&updated["status"], &updated["priority"]), (&json!("En ligne"), &json!("Haute")));
    assert_eq!(tool.call("list_problems", json!({ "status": "En ligne" })).await[0]["number"], *number);
    assert_eq!(tool.call("search", json!({ "query": "heberger" })).await["problems"][0]["status"], "En ligne");
    let (text, failed) = tool.say("list_problems", json!({ "status": "ouvert" })).await;
    assert!(failed && text.contains("À trier") && text.contains("En ligne"), "{text}");
    let (text, failed) = tool.say("update_problem", json!({ "problem": number, "priority": "vite" })).await;
    assert!(failed && text.contains("Haute"), "{text}");
}

#[tokio::test]
async fn an_assistant_takes_things_away_and_brings_a_problem_back() {
    let server = Server::new().await;
    let ada = server.solo().await;
    let tool = Tool::of(&ada).await;

    let made =
        tool.call("create_problem", json!({ "title": "Slow search", "solutions": [{ "title": "Cache" }] })).await;
    let number = made["created"]["number"].as_i64().unwrap();
    let page = tool.call("read_problem", json!({ "problem": number })).await;
    let cache = page["solutions"][0]["id"].as_str().unwrap();
    tool.call("delete_solution", json!({ "solution": cache })).await;
    let sent = tool.call("send_message", json!({ "problem": number, "text": "Too early" })).await;
    tool.call("delete_message", json!({ "message": sent["sent"] })).await;
    let page = tool.call("read_problem", json!({ "problem": number })).await;
    assert_eq!((&page["solutions"], &page["latest_messages"]), (&json!([]), &json!([])));
    tool.call("stop_agents", json!({ "problem": number })).await;

    tool.call("archive_problem", json!({ "problem": format!("#{number}") })).await;
    assert_eq!(tool.call("list_problems", json!({})).await, json!([]));
    assert_eq!(tool.call("list_problems", json!({ "archived": true })).await[0]["number"], number);
    let (said, failed) = tool.say("archive_problem", json!({ "problem": number })).await;
    assert!(failed, "{said}");
    tool.call("restore_problem", json!({ "problem": number })).await;
    assert_eq!(tool.call("list_problems", json!({})).await[0]["number"], number);
}
