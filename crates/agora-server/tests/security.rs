//! What other machines, other sites and other people of this machine can reach.

mod common;

use std::time::Duration;

use agora_types::*;
use common::*;
use reqwest::header::{COOKIE, HOST, ORIGIN};
use reqwest::{Method, StatusCode};
use serde_json::{Value, json};
use tokio::io::AsyncWriteExt;
use tokio::net::TcpListener;
use tokio::time::sleep;

/// Every kind of route, the stream and the tools included.
const ROUTES: [(Method, &str); 8] = [
    (Method::GET, "/questions"),
    (Method::POST, "/questions"),
    (Method::GET, "/questions/1/export"),
    (Method::DELETE, "/questions/1"),
    (Method::GET, "/providers"),
    (Method::PATCH, "/settings"),
    (Method::GET, "/stream"),
    (Method::POST, "/mcp"),
];

#[tokio::test]
async fn it_only_answers_its_own_machine_unless_told_otherwise() {
    let server = Server::new().await;
    let me = server.person();
    for (method, path) in ROUTES {
        // Started for this machine alone, then published by a tunnel.
        let tunnel = me.request(method.clone(), path).header("x-forwarded-for", "203.0.113.9");
        assert_eq!(refusal(tunnel.send().await.unwrap()).await, (403, "open_refused".into()), "{method} {path}");
        let network = me.request(method.clone(), path).header(HOST, "192.168.1.7:3400");
        assert_eq!(refusal(network.send().await.unwrap()).await, (403, "unknown_host".into()), "{method} {path}");
    }
    let open = Server::with(true, &[]).await;
    let read = open.person().request(Method::GET, "/questions").header(HOST, "192.168.1.7:3400");
    assert_eq!(read.header("x-forwarded-for", "192.168.1.8").send().await.unwrap().status(), StatusCode::OK);
}

#[tokio::test]
async fn behind_a_proxy_it_answers_to_its_public_name() {
    let server = Server::with(false, &["agora.example.com"]).await;
    let me = server.person();
    let through = |method: &Method, path: &str, host: &str| {
        // As a browser holds it once it was given over https.
        let request =
            me.request(method.clone(), path).header(HOST, host).header(COOKIE, format!("__Host-{}", me.cookie()));
        request.header("x-forwarded-for", "203.0.113.9").header("x-forwarded-proto", "https")
    };
    let page = through(&Method::GET, "/questions", "agora.example.com").header(ORIGIN, "https://agora.example.com");
    assert_eq!(page.header("sec-fetch-site", "same-origin").send().await.unwrap().status(), StatusCode::OK);
    for (method, path) in ROUTES {
        // This machine too: the tools it runs share its network.
        for host in ["evil.test", "agora.example.com.evil.test", "192.168.1.7:3400", "localhost:3400", "127.0.0.1"] {
            let refused = refusal(through(&method, path, host).send().await.unwrap()).await;
            assert_eq!(refused, (403, "unknown_host".into()), "{method} {path} at {host}");
        }
    }
    let health = me.http.get(&server.url).header(HOST, "localhost").send().await.unwrap();
    assert_ne!(health.status(), StatusCode::FORBIDDEN);
    let live = through(&Method::GET, "/stream", "agora.example.com").send().await.unwrap();
    assert_eq!(live.headers()["cache-control"], "no-store, no-transform", "no proxy holds the events back");
    assert_eq!(live.headers()["x-accel-buffering"], "no");
    // The links it gives open the app where the person reads it.
    let new = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": "ask", "arguments": { "question": "Which one?" } } });
    let models = Models::new(silent).await;
    me.hire(&models, ["Alpha", "Beta"]).await;
    let said =
        through(&Method::POST, "/mcp", "agora.example.com").json(&new).send().await.unwrap().text().await.unwrap();
    assert!(said.contains("https://agora.example.com/q/1"), "{said}");
}

#[tokio::test]
async fn a_page_the_person_visits_can_neither_read_nor_start_anything() {
    for (allow_open, names) in [(false, &[][..]), (true, &[]), (false, &["agora.example.com"])] {
        let server = Server::with(allow_open, names).await;
        let me = server.person();
        for (method, path) in ROUTES {
            let body = json!({ "title": "Planted", "about": "Planted" });
            let send = async |name: &str, value: &str| {
                refusal(me.request(method.clone(), path).header(name, value).json(&body).send().await.unwrap()).await.1
            };
            // DNS rebinding: evil.test resolves to this machine, so its pages and their requests look local.
            assert_eq!(send("host", "evil.test").await, "unknown_host", "{method} {path}");
            // Another program of this machine counts as another site.
            for origin in ["https://evil.test", "http://127.0.0.1:1", "null"] {
                assert_eq!(send("origin", origin).await, "bad_origin", "{method} {path} from {origin}");
            }
            // An image, a script or a link says no origin.
            for site in ["cross-site", "same-site"] {
                assert_eq!(send("sec-fetch-site", site).await, "bad_origin", "{method} {path} from {site}");
            }
        }
        assert_eq!(me.get::<Settings>("/settings").await.about, "");
        assert!(me.questions("").await.is_empty());

        // No answer ever allows another site to read it, and its own pages do pass.
        let origin = names.first().map_or(server.url.clone(), |name| format!("https://{name}"));
        let mine = me.request(Method::GET, "/questions").header(ORIGIN, origin);
        let mine = mine.header("sec-fetch-site", "same-origin").send().await.unwrap();
        assert_eq!(mine.status(), StatusCode::OK);
        assert!(!mine.headers().contains_key("access-control-allow-origin"));
        let asked = me.request(Method::OPTIONS, "/questions").header(ORIGIN, "https://evil.test").send().await.unwrap();
        assert_eq!(refusal(asked).await.1, "bad_origin");
    }
}

#[tokio::test]
async fn keys_never_come_back() {
    let models = Models::new(|_| Answer::Fail(500)).await;
    let server = Server::new().await;
    let me = server.person();
    me.hire(&models, []).await;
    let mut files = me.get::<Value>("/providers").await.to_string().into_bytes();
    for file in std::fs::read_dir(server.data()).unwrap() {
        files.extend(std::fs::read(file.unwrap().path()).unwrap());
    }
    let readable = |text: &str| files.windows(text.len()).any(|w| w == text.as_bytes());
    assert!(readable(&models.url), "the search itself works");
    assert!(!readable("sk-local-test"));
}

#[tokio::test]
async fn a_key_is_not_saved_for_someone_who_cancelled_its_check() {
    let server = Server::new().await;
    let me = server.person();
    let slow = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = format!("http://{}", slow.local_addr().unwrap());
    let provider = json!({ "vendor": "custom", "key": "sk-local-test", "baseUrl": address });
    let mut asked = tokio::select! {
        _ = me.request(Method::POST, "/providers").json(&provider).send() => panic!("nobody answered it"),
        asked = slow.accept() => asked.unwrap().0,
    };
    sleep(Duration::from_millis(50)).await;
    let models = "HTTP/1.1 200 OK\r\ncontent-length: 25\r\n\r\n{\"data\":[{\"id\":\"alpha\"}]}";
    let _ = asked.write_all(models.as_bytes()).await;
    sleep(Duration::from_millis(100)).await;
    assert!(me.get::<Vec<Provider>>("/providers").await.is_empty());
}

#[tokio::test]
async fn a_program_that_looks_for_another_way_in_is_told_that_there_is_none() {
    // Claude Code does when its key is refused. It took the page of the app for an answer, and could not read it.
    for server in [Server::new().await, Server::with(false, &["agora.example.com"]).await] {
        for path in ["oauth-protected-resource/api/mcp", "oauth-authorization-server", "openid-configuration"] {
            let asked = server.visitor().http.get(format!("{}/.well-known/{path}", server.url)).send().await.unwrap();
            assert_eq!(asked.status(), StatusCode::NOT_FOUND, "{path}");
            assert!(asked.text().await.unwrap().is_empty(), "{path}");
        }
        // The last thing it tries, and the only answer it shows.
        let asked = server.visitor().http.post(format!("{}/register", server.url)).send().await.unwrap();
        assert_eq!(asked.status(), StatusCode::METHOD_NOT_ALLOWED);
        assert!(asked.text().await.unwrap().contains("send it as X-Agora-Key"));
    }
}

#[tokio::test]
async fn what_cannot_be_read_is_refused_politely() {
    let server = Server::new().await;
    let me = server.person();
    let send = async |body: String| {
        let request = me.request(Method::POST, "/questions").header("content-type", "application/json");
        refusal(request.body(body).send().await.unwrap()).await
    };
    assert_eq!(send("{".into()).await, (400, "invalid_body".into()));
    // The longest context goes through, even written with escapes: it is only refused because no model is there.
    let longest = format!("{{\"title\":\"Long\",\"context\":\"{}\"}}", "\\ud83e\\udd14".repeat(24_000));
    assert_eq!(send(longest).await, (409, "no_agent_available".into()));
    let about = |length: usize| json!({ "about": "a".repeat(length) });
    assert_eq!(me.refused(Method::PATCH, "/settings", about(900_000)).await, (400, "about_too_long".into()));
    // Beyond that, nothing is kept, and whoever sent it still reads why.
    for length in [1_000_000, 3_000_000, 10_000_000] {
        for _ in 0..3 {
            assert_eq!(me.refused(Method::PATCH, "/settings", about(length)).await, (413, "body_too_large".into()));
        }
    }
    let plain = me.request(Method::POST, "/questions").body("{\"title\":\"Forged by a form\"}").send().await.unwrap();
    assert_eq!(refusal(plain).await, (415, "invalid_body".into()));
    let team = Server::with(false, &["agora.example.com"]).await;
    let long = json!({ "email": "a".repeat(20_000), "password": "" });
    assert_eq!(team.visitor().refused(Method::POST, "/sign-in", long).await, (413, "body_too_large".into()));
    // One shape for every refusal, the ones of the framework included.
    assert_eq!(me.refused(Method::PUT, "/questions", json!({})).await, (405, "invalid_body".into()));
    assert_eq!(me.refused(Method::GET, "/questions?deleted=maybe", json!({})).await, (400, "invalid_body".into()));
    assert_eq!(me.refused(Method::GET, "/problems", json!({})).await, (404, "route_not_found".into()));
}
