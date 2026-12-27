//! What a tool of this machine does over MCP.

mod common;

use common::*;
use reqwest::Method;
use serde_json::{Value, json};

struct Tool(Person);

impl Tool {
    async fn rpc(&self, method: &str, params: Value) -> Value {
        let request = json!({ "jsonrpc": "2.0", "id": 7, "method": method, "params": params });
        let answer: Value = self.0.post("/mcp", request).await;
        assert_eq!(answer["id"], 7);
        answer
    }

    /// What the tool says, and whether it is an error.
    async fn say(&self, name: &str, arguments: Value) -> (String, bool) {
        let answer = self.rpc("tools/call", json!({ "name": name, "arguments": arguments })).await;
        let result = &answer["result"];
        (result["content"][0]["text"].as_str().unwrap().to_owned(), result["isError"] == true)
    }

    async fn call(&self, name: &str, arguments: Value) -> String {
        let (text, failed) = self.say(name, arguments).await;
        assert!(!failed, "{name}: {text}");
        text
    }

    async fn list(&self, arguments: Value) -> Value {
        serde_json::from_str(&self.call("list_questions", arguments).await).unwrap()
    }
}

#[tokio::test]
async fn it_follows_the_protocol() {
    let models = Models::new(debating).await;
    let server = Server::new().await;
    let tool = Tool(server.person());
    tool.0.hire(&models, ["Alpha"]).await;

    let hello = tool.rpc("initialize", json!({ "protocolVersion": "2025-06-18" })).await;
    assert_eq!(hello["result"]["protocolVersion"], "2025-06-18");
    assert!(hello["result"]["instructions"].as_str().unwrap().contains("ready to answer: Alpha."));
    let hello = tool.rpc("initialize", json!({ "protocolVersion": "1999-01-01" })).await;
    assert_eq!(hello["result"]["protocolVersion"], "2025-11-25");
    assert_eq!(tool.rpc("ping", json!({})).await["result"], json!({}));
    assert_eq!(tool.rpc("resources/list", json!({})).await["error"]["code"], -32601);
    assert_eq!(tool.rpc("tools/call", json!({ "name": "nope" })).await["error"]["code"], -32602);

    let post = |body: Value| tool.0.request(Method::POST, "/mcp").json(&body).send();
    let silent = post(json!({ "jsonrpc": "2.0", "method": "notifications/initialized" })).await.unwrap();
    assert_eq!(silent.status(), 202);
    let invalid: Value = post(json!([1])).await.unwrap().json().await.unwrap();
    assert_eq!(invalid["error"]["code"], -32600);
    assert_eq!(tool.0.request(Method::GET, "/mcp").send().await.unwrap().status(), 405);

    // Everything listed runs, and refuses arguments that miss what its schema requires.
    let list = tool.rpc("tools/list", json!({})).await;
    let tools = list["result"]["tools"].as_array().unwrap();
    let names: Vec<_> = tools.iter().filter_map(|tool| tool["name"].as_str()).collect();
    assert_eq!(names[..4], ["ask", "wait_for_result", "read_question", "list_questions"]);
    assert_eq!(names[4..], ["go_again", "decide", "stop_debate", "delete_question", "restore_question"]);
    for listed in tools {
        let answer = tool.rpc("tools/call", json!({ "name": listed["name"], "arguments": {} })).await;
        let requires = !listed["inputSchema"]["required"].as_array().unwrap().is_empty();
        assert_eq!(answer["result"]["isError"], requires, "{answer}");
    }
    // Clients ask before a tool that takes something away, or that reaches outside.
    let hinted = |hint: &str| -> Vec<&str> {
        tools.iter().filter(|t| t["annotations"][hint] == true).filter_map(|t| t["name"].as_str()).collect()
    };
    assert_eq!(hinted("destructiveHint"), ["decide", "stop_debate", "delete_question"]);
    assert_eq!(hinted("openWorldHint"), ["ask", "go_again"]);
}

#[tokio::test]
async fn a_tool_has_a_question_debated_and_writes_the_decision_down() {
    let models = Models::new(debating).await;
    let server = Server::new().await;
    let tool = Tool(server.person());
    tool.0.hire(&models, ["Alpha", "Beta"]).await;

    let asked = tool.call("ask", json!({ "question": "Which database?", "context": "One server." })).await;
    let link = format!("{}/q/1", server.url);
    assert!(asked.contains(&link) && asked.contains("wait_for_result with question: 1"), "{asked}");
    let result = tool.call("wait_for_result", json!({ "question": 1 })).await;
    for said in [
        &link,
        "**Keep SQLite.**",
        "1. **Keep SQLite**",
        "At first: Postgres it is.",
        "> One server.",
        "Objection from: Beta",
    ] {
        assert!(result.contains(said), "{said} in {result}");
    }
    assert_eq!(tool.call("read_question", json!({ "question": "#1" })).await, result);

    let (refused, failed) = tool.say("decide", json!({ "question": 1, "option": 2 })).await;
    assert!(failed && refused.contains("This option does not exist"), "{refused}");
    tool.call("decide", json!({ "question": 1, "option": 1 })).await;
    let listed = tool.list(json!({ "search": "sqlite" })).await;
    assert_eq!((&listed[0]["state"], &listed[0]["decision"]), (&json!("decided"), &json!("Keep SQLite")));
    tool.call("decide", json!({ "question": 1, "text": "Neither." })).await;
    assert_eq!(tool.list(json!({})).await[0]["decision"], "Neither.");

    // One model alone, by its name.
    let again = json!({ "question": 1, "text": "Sure?", "models": ["beta"], "wait": true });
    assert!(tool.call("go_again", again).await.contains("Round 1: one model asked alone"));
    let (refused, failed) = tool.say("go_again", json!({ "question": 1, "models": ["Zoe"] })).await;
    assert!(failed && refused.contains("Zoe") && refused.contains("Alpha, Beta"), "{refused}");
}

#[tokio::test]
async fn a_tool_learns_why_nothing_came() {
    let models = Models::new(silent).await;
    let server = Server::new().await;
    let tool = Tool(server.person());
    let (refused, failed) = tool.say("ask", json!({ "question": "Which database?" })).await;
    assert!(failed && refused.starts_with("No model can answer"), "{refused}");
    assert_eq!(tool.list(json!({})).await, json!([]));

    tool.0.hire(&models, ["Alpha", "Beta"]).await;
    models.now(|call| if call.model == "beta" { Answer::Fail(401) } else { debating(call) });
    let said = tool.call("ask", json!({ "question": "Which database?", "wait": true })).await;
    assert!(said.contains("Beta: Access was refused."), "{said}");
    assert!(said.contains("The debate: Only Alpha could answer"), "{said}");
    let (refused, failed) = tool.say("read_question", json!({ "question": 99 })).await;
    assert!(failed && refused == "This question does not exist.", "{refused}");
}

#[tokio::test]
async fn a_tool_takes_a_question_away_and_brings_it_back() {
    let models = Models::new(silent).await;
    let server = Server::new().await;
    let tool = Tool(server.person());
    tool.0.hire(&models, ["Alpha", "Beta"]).await;
    let one = json!({ "question": 1 });
    tool.call("ask", json!({ "question": "Which database?" })).await;
    assert_eq!(tool.list(json!({})).await[0]["state"], "debating");
    tool.call("stop_debate", one.clone()).await;
    assert_eq!(tool.list(json!({})).await[0]["state"], "your_turn");
    assert!(tool.call("stop_debate", one.clone()).await.starts_with("No debate"));

    tool.call("delete_question", one.clone()).await;
    assert_eq!(tool.list(json!({})).await, json!([]));
    assert_eq!(tool.list(json!({ "deleted": true })).await[0]["number"], 1);
    tool.call("restore_question", one).await;
    assert_eq!(tool.list(json!({})).await[0]["deleted"], Value::Null);
}
