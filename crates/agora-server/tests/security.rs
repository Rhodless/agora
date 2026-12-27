//! What the network, other sites, members and keys can reach.

mod common;

use agora_server::Options;
use agora_types::*;
use common::*;
use reqwest::header::{HOST, ORIGIN, WWW_AUTHENTICATE};
use reqwest::{Body, Method, StatusCode};
use serde_json::{Value, json};

/* ---------- Setup ---------- */

#[tokio::test]
async fn a_new_instance_goes_from_nobody_to_ready() {
    let server = Server::new().await;
    let ada = server.visitor();
    let stage = async || ada.get::<Instance>("/instance").await.setup;

    let new: Instance = ada.get("/instance").await;
    assert_eq!((new.setup, new.needs_setup_token), (SetupStage::Owner, false));
    assert_eq!(ada.refused(Method::GET, "/problems", json!({})).await, (401, "signed_out".into()));

    let user: User = ada.post("/setup/owner", owner(SignInMode::None)).await;
    assert_eq!((user.role, user.owner, user.email), (Role::Admin, true, None));
    assert_eq!(stage().await, SetupStage::Configure);
    let again = ada.refused(Method::POST, "/setup/owner", owner(SignInMode::Email)).await;
    assert_eq!(again, (409, "already_set_up".into()));

    let settings: Settings = ada.patch("/settings", json!({ "context": "Five people.", "debateRounds": 2 })).await;
    assert_eq!((settings.workspace_name.as_str(), settings.debate_rounds), ("Acme", 2));
    ada.done("/setup/finish").await;
    assert_eq!(stage().await, SetupStage::Done);

    // Without sign-in, any browser of this machine is the owner, and nobody can be invited.
    assert_eq!(server.visitor().get::<User>("/me").await.id, user.id);
    let bob = json!({ "email": "bob@acme.test", "name": "Bob", "role": "member" });
    assert_eq!(ada.refused(Method::POST, "/users", bob).await, (409, "sign_in_off".into()));
}

#[tokio::test]
async fn a_personal_instance_does_not_answer_the_network_by_accident() {
    let server = Server::new().await;
    server.solo().await;
    // Started for this machine alone, then published by a tunnel.
    let tunnel = server.visitor().request(Method::GET, "/problems").header("x-forwarded-for", "203.0.113.9");
    assert_eq!(refusal(tunnel.send().await.unwrap()).await, (403, "open_refused".into()));
    let server = server.restart(Options { exposed: true, ..Options::default() }).await;
    assert_eq!(server.visitor().refused(Method::GET, "/problems", json!({})).await, (403, "open_refused".into()));
    let server = server.restart(Options { exposed: true, allow_open: true, ..Options::default() }).await;
    assert!(server.visitor().get::<User>("/me").await.owner, "unless its owner says so");
}

/* ---------- Once inside ---------- */

#[tokio::test]
async fn a_member_cannot_touch_the_settings() {
    let server = Server::new().await;
    let ada = server.team().await;
    let owner_path = format!("/users/{}", ada.get::<User>("/me").await.id);
    let (bob, bob_id) = server.colleague(&ada, "Bob", Role::Member).await;
    let bob_path = format!("/users/{bob_id}");
    let provider = json!({ "vendor": "custom", "key": null, "baseUrl": "http://127.0.0.1:1/v1" });
    let mail = json!({ "host": "h", "port": 25, "username": "", "from": "a@b.test" });
    for (method, path, body) in [
        (Method::PATCH, "/settings", json!({ "debateRounds": 1 })),
        (Method::PUT, "/settings/sign-in", json!({ "mode": "none", "join": "invite" })),
        (Method::GET, "/settings/mail", json!({})),
        (Method::PUT, "/settings/mail", mail),
        (Method::DELETE, "/settings/mail", json!({})),
        (Method::POST, "/settings/mail/test", json!({ "to": "bob@acme.test" })),
        (Method::POST, "/users", json!({ "email": "eve@acme.test", "name": "Eve", "role": "admin" })),
        (Method::PATCH, &bob_path, json!({ "role": "admin" })),
        (Method::DELETE, &bob_path, json!({})),
        (Method::POST, &format!("{owner_path}/link"), json!({})),
        (Method::POST, "/providers", provider),
        (Method::POST, "/providers/refresh", json!({})),
        (Method::PATCH, "/providers/x", json!({})),
        (Method::DELETE, "/providers/x", json!({})),
        (Method::POST, "/agents", json!({ "name": "Eve", "providerId": "x" })),
        (Method::PATCH, "/agents/x", json!({})),
        (Method::DELETE, "/agents/x", json!({})),
        (Method::POST, "/setup/finish", json!({})),
    ] {
        assert_eq!(bob.refused(method.clone(), path, body).await, (403, "admins_only".into()), "{method} {path}");
    }
}

#[tokio::test]
async fn what_belongs_to_someone_stays_theirs() {
    let server = Server::new().await;
    let ada = server.team().await;
    let (bob, _) = server.colleague(&ada, "Bob", Role::Member).await;
    let problem = ada.problem("Hers").await.summary.id;
    let message = ada.say(&problem, "Her words").await.id;
    let key: Value = ada.post("/tokens", json!({ "name": "Laptop" })).await;
    let solution: Solution = ada.post(&format!("/problems/{problem}/solutions"), json!({ "title": "Hers" })).await;

    for (method, path, code) in [
        (Method::PATCH, format!("/messages/{message}"), "message_edit_forbidden"),
        (Method::DELETE, format!("/messages/{message}"), "message_delete_forbidden"),
        (Method::DELETE, format!("/problems/{problem}"), "archive_forbidden"),
        (Method::DELETE, format!("/solutions/{}", solution.id), "delete_solution_forbidden"),
        (Method::DELETE, format!("/tokens/{}", key["token"]["id"].as_str().unwrap()), "token_not_found"),
    ] {
        assert_eq!(bob.refused(method.clone(), &path, json!({ "text": "His" })).await.1, code, "{method} {path}");
    }
    assert!(bob.get::<Vec<ApiToken>>("/tokens").await.is_empty());
    assert_eq!(ada.get::<Vec<ApiToken>>("/tokens").await.len(), 1);
    assert_eq!(ada.conversation(&problem).await[0].text, "Her words");
}

#[tokio::test]
async fn a_key_opens_the_tool_server_and_nothing_else() {
    let server = Server::new().await;
    let ada = server.team().await;
    let created: Value = ada.post("/tokens", json!({ "name": "Laptop" })).await;
    let key = created["secret"].as_str().unwrap();
    let outside = server.visitor();

    for path in ["/me", "/problems", "/users", "/stream", "/tokens"] {
        let answer = outside.request(Method::GET, path).bearer_auth(key).send().await.unwrap();
        assert_eq!(refusal(answer).await, (401, "signed_out".into()), "{path}");
    }
    let ping = async |person: &Person, key: &str| {
        let body = json!({ "jsonrpc": "2.0", "id": 1, "method": "ping" });
        person.request(Method::POST, "/mcp").bearer_auth(key).json(&body).send().await.unwrap()
    };
    assert_eq!(ping(&outside, key).await.status(), StatusCode::OK);
    let refused = ping(&ada, "agora_guess").await;
    assert_eq!(refused.status(), StatusCode::UNAUTHORIZED, "a session does not replace a key");
    assert_eq!(refused.headers()[WWW_AUTHENTICATE], "Bearer");

    ada.delete(&format!("/tokens/{}", created["token"]["id"].as_str().unwrap())).await;
    assert_eq!(refusal(ping(&outside, key).await).await, (401, "token_refused".into()));
}

#[tokio::test]
async fn secrets_never_come_back() {
    let models = Models::new(|_| Answer::Fail(500)).await;
    let server = Server::new().await;
    let ada = server.team().await;
    ada.hire(&models, []).await;
    let mail = json!({ "host": "smtp.acme.test", "port": 587, "username": "agora", "password": "mail-secret", "from": "agora@acme.test" });
    let _: Value = ada.put("/settings/mail", mail).await;

    let shown = format!("{} {}", ada.get::<Value>("/providers").await, ada.get::<Value>("/settings/mail").await);
    let mut files = shown.into_bytes();
    for file in std::fs::read_dir(server.data()).unwrap() {
        files.extend(std::fs::read(file.unwrap().path()).unwrap());
    }
    let readable = |text: &str| files.windows(text.len()).any(|w| w == text.as_bytes());
    assert!(readable("smtp.acme.test"), "the search itself works");
    for secret in ["sk-local-test", "mail-secret", PASSWORD] {
        assert!(!readable(secret), "{secret}");
    }
}

/* ---------- Requests from elsewhere ---------- */

#[tokio::test]
async fn other_sites_cannot_reach_it_through_a_browser() {
    let server = Server::with(Options { allowed_hosts: vec!["agora.lan".into()], ..Options::default() }).await;
    let ada = server.solo().await;
    let create = || ada.request(Method::POST, "/problems").json(&json!({ "title": "Planted" }));

    // DNS rebinding: evil.test resolves to this machine, so its pages and their requests look local.
    let rebound = ada.request(Method::GET, "/problems").header(HOST, "evil.test");
    assert_eq!(refusal(rebound.send().await.unwrap()).await, (403, "unknown_host".into()));
    let known = ada.request(Method::GET, "/problems").header(HOST, "agora.lan:3400");
    assert_eq!(known.send().await.unwrap().status(), StatusCode::OK);

    for origin in ["https://evil.test", "http://127.0.0.1:1", "null"] {
        let refused = refusal(create().header(ORIGIN, origin).send().await.unwrap()).await;
        assert_eq!(refused, (403, "bad_origin".into()), "{origin}");
    }
    assert!(ada.get::<Vec<ProblemSummary>>("/problems").await.is_empty());
    assert_eq!(create().header(ORIGIN, &server.url).send().await.unwrap().status(), StatusCode::OK);
}

#[tokio::test]
async fn a_body_too_large_or_unreadable_is_refused_politely() {
    let server = Server::new().await;
    server.team().await;
    let stranger = server.visitor();
    let send = async |body: Body| {
        let request = stranger.request(Method::POST, "/auth/login").header("content-type", "application/json");
        refusal(request.body(body).send().await.unwrap()).await
    };
    assert_eq!(send("{".into()).await, (400, "invalid_body".into()));
    assert_eq!(send(vec![b' '; 5_000_000].into()).await, (413, "body_too_large".into()));
    // Without a length announced, it is counted on the way.
    let pieces = futures_util::stream::iter((0..50).map(|_| Ok::<_, std::io::Error>(vec![b' '; 100_000])));
    assert_eq!(send(Body::wrap_stream(pieces)).await, (413, "body_too_large".into()));
}
