//! Problems, conversations, search, and the embedded web app.

mod common;

use std::time::Duration;

use agora_types::*;
use common::*;
use reqwest::Method;
use serde_json::json;

#[tokio::test]
async fn a_problem_from_its_creation_to_the_archive() {
    let server = Server::new().await;
    let ada = server.solo().await;
    let problem = ada.problem("Where do we host?").await;
    let path = format!("/problems/{}", problem.summary.id);

    let page = json!({ "type": "doc", "content": [{ "type": "paragraph" }] });
    let save = json!({ "body": page, "bodyText": "Budget: 200", "bodyVersion": problem.body_version });
    let saved: BodySaved = ada.put(&format!("{path}/body"), &save).await;
    assert!(saved.body_version > problem.body_version);
    assert_eq!(ada.refused(Method::PUT, &format!("{path}/body"), &save).await, (409, "page_changed".into()));

    ada.send(Method::PUT, &format!("{path}/favorite"), json!({ "on": true })).await;
    ada.send(Method::PUT, &format!("{path}/read"), json!({})).await;
    let solution: Solution = ada.post(&format!("{path}/solutions"), json!({ "title": "Our own servers" })).await;
    let vote = format!("/solutions/{}/vote", solution.id);
    ada.send(Method::PUT, &vote, json!({ "value": "approve" })).await;
    let forgotten = ada.refused(Method::PUT, &vote, json!({ "comment": "cheap" })).await;
    assert_eq!(forgotten, (400, "invalid_body".into()), "a vote is taken back on purpose");
    let _: Solution = ada.patch(&format!("/solutions/{}", solution.id), json!({ "status": "chosen" })).await;
    let now: ProblemDetail = ada.get(&path).await;
    assert!(now.summary.favorite);
    assert_eq!(now.body, page);
    assert_eq!(now.summary.status, "decided");
    assert_eq!(now.solutions[0].votes.len(), 1);

    ada.delete(&path).await;
    assert!(ada.get::<Vec<ProblemSummary>>("/problems").await.is_empty());
    let archived: Vec<ProblemSummary> = ada.get("/problems?archived=true").await;
    assert_eq!(archived.iter().map(|p| &p.id).collect::<Vec<_>>(), [&problem.summary.id]);
    // Its page can still be read, and nothing in it changes.
    assert_eq!(ada.get::<ProblemDetail>(&path).await.summary.archived_at, archived[0].archived_at);
    assert!(ada.conversation(&problem.summary.id).await.is_empty());
    let late = ada.refused(Method::POST, &format!("{path}/messages"), json!({ "text": "Too late" })).await;
    assert_eq!(late, (409, "problem_archived".into()));
    assert_eq!(ada.refused(Method::PATCH, &path, json!({ "title": "x" })).await, (409, "problem_archived".into()));
    ada.done(&format!("{path}/restore")).await;
    assert_eq!(ada.get::<ProblemDetail>(&path).await.solutions.len(), 1);
    ada.delete(&format!("/solutions/{}", solution.id)).await;
    assert_eq!(ada.status_of(&problem.summary.id).await, "to_decide");
}

#[tokio::test]
async fn a_conversation_is_read_page_by_page_edited_and_found() {
    let server = Server::new().await;
    let ada = server.solo().await;
    let problem = ada.problem("Where do we host?").await.summary.id;
    for i in 0..=MESSAGE_PAGE {
        ada.say(&problem, &format!("message {i}")).await;
    }
    let latest = ada.conversation(&problem).await;
    assert_eq!(latest.len(), MESSAGE_PAGE);
    let older: Vec<Message> = ada.get(&format!("/problems/{problem}/messages?before={}", latest[0].created_at)).await;
    assert_eq!(older.iter().map(|m| m.text.as_str()).collect::<Vec<_>>(), ["message 0"]);

    let id = &older[0].id;
    let edited: Message = ada.patch(&format!("/messages/{id}"), json!({ "text": "an **élève**" })).await;
    assert!(edited.edited_at.is_some());
    let found: SearchResults = ada.get("/search?q=eleve").await;
    assert_eq!(found.messages.iter().map(|m| &m.id).collect::<Vec<_>>(), [id]);
    let reacted: Message = ada.put(&format!("/messages/{id}/reaction"), json!({ "emoji": "👍", "on": true })).await;
    assert_eq!(reacted.reactions.len(), 1);

    let reply = json!({ "text": "in a thread", "threadId": id });
    let _: Message = ada.post(&format!("/problems/{problem}/messages"), reply).await;
    assert_eq!(ada.replies(id).await.len(), 1);
    ada.delete(&format!("/messages/{id}")).await;
    assert_eq!(ada.refused(Method::DELETE, &format!("/messages/{id}"), ()).await.0, 404);
}

#[tokio::test]
async fn an_address_that_is_not_the_api_belongs_to_the_web_app() {
    let server = Server::new().await;
    let ada = server.solo().await;
    let visitor = server.visitor();
    for unknown in ["", "/", "/nothing/here"] {
        assert_eq!(visitor.refused(Method::GET, unknown, ()).await, (404, "route_not_found".into()));
    }
    // The framework has its own way to say no: callers must not see it.
    let method = visitor.request(Method::PUT, "/problems").send().await.unwrap();
    assert!(method.headers()["allow"].to_str().unwrap().contains("GET"));
    assert_eq!(refusal(method).await, (405, "invalid_body".into()));
    for bad in ["/problems/%FF", "/search?q=a&q=b", "/problems/x/messages?before=abc"] {
        assert_eq!(ada.refused(Method::GET, bad, ()).await, (400, "invalid_body".into()), "{bad}");
    }

    let get = |path: &str| visitor.http.get(format!("{}{path}", server.url)).send();
    let home = get("/").await.unwrap();
    let problem = get("/p/abc").await.unwrap();
    // Built or not, every address of the app gives the same page.
    assert_eq!(home.status(), problem.status());
    assert!(problem.headers()["content-type"].to_str().unwrap().starts_with("text/html"));
    assert_eq!(home.text().await.unwrap(), problem.text().await.unwrap());
    assert_eq!(get("/_next/static/gone.js").await.unwrap().status(), 404);
}

#[tokio::test]
async fn a_key_whose_check_was_cancelled_is_not_saved() {
    let server = Server::new().await;
    let ada = server.solo().await;
    let slow = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let body = json!({ "vendor": "custom", "baseUrl": format!("http://{}", slow.local_addr().unwrap()) });
    let before = ada.get::<Vec<Provider>>("/providers").await.len();

    let adding = ada.request(Method::POST, "/providers").json(&body).send();
    let (mut asked, _) = tokio::select! {
        _ = adding => panic!("the model server has not answered yet"),
        connection = slow.accept() => connection.unwrap(),
    };
    // The check ends with the request, instead of waiting for an answer that would save the key.
    let mut rest = Vec::new();
    let closed = tokio::io::AsyncReadExt::read_to_end(&mut asked, &mut rest);
    tokio::time::timeout(Duration::from_secs(5), closed).await.expect("the check goes on").unwrap();
    assert_eq!(ada.get::<Vec<Provider>>("/providers").await.len(), before);
}

#[tokio::test]
async fn admins_name_the_statuses_and_everyone_follows() {
    let server = Server::new().await;
    let ada = server.team().await;
    let (bob, _) = server.colleague(&ada, "Bob", Role::Member).await;
    let problem = ada.problem("Where do we host?").await.summary.id;
    let mut tab = bob.live().await;

    let shipped = json!({ "name": "Shipped", "kind": "decided", "color": "green", "icon": "rocket" });
    let status: Status = ada.post("/statuses", &shipped).await;
    tab.until("the new status", |event| (event == Event::Labels).then_some(())).await;
    assert_eq!(bob.get::<Labels>("/labels").await.statuses[4], status);
    let one = format!("/statuses/{}", status.id);
    let someday = json!({ "name": "Someday", "color": "gray", "icon": "" });
    for (method, path, body) in [
        (Method::POST, "/statuses", shipped),
        (Method::PATCH, one.as_str(), json!({ "name": "Done" })),
        (Method::DELETE, one.as_str(), json!({})),
        (Method::POST, "/priorities", someday.clone()),
        (Method::PATCH, "/priorities/low", json!({ "name": "Later" })),
        (Method::DELETE, "/priorities/low", json!({})),
    ] {
        assert_eq!(bob.refused(method.clone(), path, body).await.0, 403, "{method} {path}");
    }

    let _: ProblemDetail = bob.patch(&format!("/problems/{problem}"), json!({ "status": status.id })).await;
    let lost = bob.refused(Method::PATCH, &format!("/problems/{problem}"), json!({ "status": "nope" })).await;
    assert_eq!(lost, (404, "status_not_found".into()));
    assert_eq!(ada.refused(Method::DELETE, &one, json!({})).await, (409, "label_in_use".into()));
    ada.delete(&format!("{one}?moveTo=dropped")).await;
    assert_eq!(bob.status_of(&problem).await, "dropped");

    let _: Priority = ada.patch("/priorities/low", json!({ "name": "Later", "position": 0, "default": true })).await;
    let back: Priority = ada.patch("/priorities/low", json!({ "name": null })).await;
    assert_eq!((back.name, back.position, back.default), (None, 0, true));
    let _: Priority = ada.post("/priorities", someday).await;
    assert_eq!(ada.problem("And then?").await.summary.priority, "low");
}
