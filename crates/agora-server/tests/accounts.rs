//! Who gets in where people sign in, what each may do, and whose name stays on it.

mod common;

use std::cell::Cell;
use std::fs;
use std::io::{BufRead, BufReader};
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::time::Duration;

use agora_types::*;
use common::*;
use futures_util::StreamExt;
use reqwest::header::{HOST, HeaderMap, SET_COOKIE};
use reqwest::{Method, RequestBuilder, Response};
use serde_json::{Value, json};
use tokio::sync::Notify;

const NAME: &str = "agora.example.com";

async fn team() -> Server {
    Server::with(false, &[NAME]).await
}

/// Every route of the API, read from the source: one added later is walked too.
fn routes() -> Vec<(Method, String)> {
    let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let files = fs::read_dir(source.join("routes")).unwrap().map(|file| file.unwrap().path());
    let mut routes = Vec::new();
    for file in files.chain([source.join("mcp.rs")]) {
        let code = fs::read_to_string(file).unwrap();
        for route in code.split(".route(\"").skip(1) {
            let (path, handlers) = route.split_once('"').unwrap();
            let handlers = handlers.split(".route(").next().unwrap().split('}').next().unwrap();
            for method in [Method::GET, Method::POST, Method::PUT, Method::PATCH, Method::DELETE] {
                if handlers.contains(&format!("{}(", method.as_str().to_lowercase())) {
                    routes.push((method, path.to_owned()));
                }
            }
        }
    }
    assert!(routes.len() > 35, "the scan found only {routes:?}");
    routes
}

fn is_open(method: &Method, path: &str) -> bool {
    matches!(path, "/sign-in" | "/sign-out" | "/links/{token}") || (method, path) == (&Method::GET, "/me")
}

/// What everyone who signed in may do. The rest is for admins.
const FOR_EVERYONE: [&str; 21] = [
    "PATCH /me",
    "POST /me/key",
    "DELETE /me/key",
    "GET /people",
    "GET /settings",
    "PATCH /settings",
    "GET /agents",
    "GET /providers",
    "GET /stream",
    "POST /mcp",
    "GET /questions",
    "POST /questions",
    "GET /questions/{id}",
    "DELETE /questions/{id}",
    "POST /questions/{id}/restore",
    "POST /questions/{id}/debates",
    "PUT /questions/{id}/decision",
    "DELETE /questions/{id}/decision",
    "GET /questions/{id}/export",
    "POST /debates/{id}/stop",
    "GET /nowhere",
];

#[tokio::test]
async fn every_route_is_closed_without_a_session_and_the_ones_that_manage_to_whoever_is_no_admin() {
    for server in [team().await, Server::with(true, &[]).await] {
        let (visitor, bob) = (server.visitor(), server.member("Bob").await);
        let nowhere = (Method::GET, "/nowhere".to_owned());
        for (method, path) in routes().into_iter().chain([nowhere]).filter(|(method, path)| !is_open(method, path)) {
            let route = format!("{method} {path}");
            let path = path.replace("{id}", "x");
            let refused = refusal(visitor.request(method.clone(), &path).send().await.unwrap()).await;
            let code = if path == "/mcp" { "key_refused" } else { "signed_out" };
            assert_eq!(refused, (401, code.into()), "{route}");

            let answer = bob.request(method, &path).send().await.unwrap();
            if FOR_EVERYONE.contains(&route.as_str()) {
                assert!(![401, 403].contains(&answer.status().as_u16()), "{route}");
            } else {
                assert_eq!(refusal(answer).await, (403, "admins_only".into()), "{route}");
            }
        }
        // The page and its files hold nothing.
        assert_ne!(visitor.http.get(format!("{}/join/x", server.url)).send().await.unwrap().status(), 401);
    }
}

#[tokio::test]
async fn nothing_of_this_exists_on_ones_own_computer() {
    // compose.yaml gives the name `localhost`, which opens it to nobody.
    for server in [Server::new().await, Server::with(false, &["localhost"]).await] {
        let me = server.person();
        let nobody = Me { accounts: false, empty: false, person: None, has_key: false };
        assert_eq!(me.get::<Me>("/me").await, nobody);
        for (method, path) in routes() {
            let about_people =
                ["/people", "/links", "/sign-in", "/sign-out", "/me"].iter().any(|p| path.starts_with(p));
            if about_people && (&method, path.as_str()) != (&Method::GET, "/me") {
                let refused = me.refused(method.clone(), &path, json!({})).await;
                assert_eq!(refused, (409, "accounts_off".into()), "{method} {path}");
            }
        }
        let models = Models::new(silent).await;
        me.hire(&models, ["Alpha", "Beta"]).await;
        let asked = me.ask("Which database?").await;
        assert_eq!((asked.summary.asked_by, &asked.debates[0].asked_by), (None, &None));
        me.send(Method::DELETE, "/questions/1").await;
        let deleted = me.question("1").await;
        assert_eq!((deleted.summary.deleted_by, &deleted.debates[0].stopped_by), (None, &None));
    }
}

#[tokio::test]
async fn passwords_open_sessions_and_signing_out_closes_them() {
    let server = team().await;
    let visitor = server.visitor();
    let unknown = Me { accounts: true, empty: false, person: None, has_key: false };
    assert_eq!(visitor.get::<Me>("/me").await, unknown);
    let send = |body: Value| visitor.request(Method::POST, "/sign-in").json(&body).send();
    let mut answers = Vec::new();
    for (email, password) in [("ada@example.com", "wrong password"), ("nobody@example.com", PASSWORD)] {
        let answer = send(json!({ "email": email, "password": password })).await.unwrap();
        assert_eq!(answer.status(), 401);
        answers.push(answer.text().await.unwrap());
    }
    assert!(answers[0] == answers[1] && answers[0].contains("wrong_credentials"), "{answers:?}");

    let right = json!({ "email": " Ada@EXAMPLE.com ", "password": PASSWORD });
    let answer = send(right.clone()).await.unwrap();
    let cookie = answer.headers()[SET_COOKIE].to_str().unwrap().to_owned();
    for part in ["HttpOnly", "SameSite=Lax", "Path=/", "Max-Age=2592000"] {
        assert!(cookie.contains(part), "{part} in {cookie}");
    }
    assert!(!cookie.contains("Secure"), "{cookie}");
    let ada = visitor.with_cookie(answer).await;
    assert!(ada.me().await.admin && ada.me().await.seen_at.is_some());

    let gone = ada.request(Method::POST, "/sign-out").send().await.unwrap();
    assert_eq!(
        (gone.status().as_u16(), gone.headers()[SET_COOKIE].to_str().unwrap().contains("Max-Age=0")),
        (204, true)
    );
    assert_eq!(ada.refused(Method::GET, "/questions", ()).await.0, 401, "a copied cookie dies with the session");
    ada.send(Method::POST, "/sign-out").await;
    visitor.send(Method::POST, "/sign-out").await;
    assert_eq!(server.person().me().await.name, "Ada", "her other session goes on");

    let https = visitor.request(Method::POST, "/sign-in").header("x-forwarded-proto", "https").json(&right);
    assert!(https.send().await.unwrap().headers()[SET_COOKIE].to_str().unwrap().ends_with("; Secure"));
}

#[tokio::test]
async fn guessing_a_password_is_cut_short() {
    let server = team().await;
    let visitor = server.visitor().from("203.0.113.9");
    let guess = |password: &str| json!({ "email": "ada@example.com", "password": password });
    for _ in 0..8 {
        assert_eq!(visitor.refused(Method::POST, "/sign-in", guess("not this one")).await.0, 401);
    }
    let answer = visitor.request(Method::POST, "/sign-in").json(&guess(PASSWORD)).send().await.unwrap();
    assert_eq!(answer.status(), 429);
    let said: ApiError = answer.json().await.unwrap();
    assert_eq!(said.error, Note::new("too_many_attempts").with("minutes", 15));
    // An address without an account is counted the same.
    let unknown = json!({ "email": "nobody@example.com", "password": PASSWORD });
    for expected in [[401; 8].as_slice(), &[429]].concat() {
        assert_eq!(visitor.refused(Method::POST, "/sign-in", &unknown).await.0, expected);
    }
    // The one who guesses is kept out, not Ada somewhere else.
    server.visitor().from("192.0.2.7").sign_in("Ada", PASSWORD).await;
    // Nor can the current password be guessed from a session left open.
    let ada = server.person().from("203.0.113.9");
    let change = json!({ "password": { "current": "not this one", "next": "another long one" } });
    for expected in [[400; 8].as_slice(), &[429]].concat() {
        assert_eq!(ada.refused(Method::PATCH, "/me", &change).await.0, expected);
    }
}

/// Does it again and again, six at a time, while something else happens. Everything that went through.
async fn meanwhile<T>(send: impl Fn() -> RequestBuilder, happens: impl Future<Output = T>) -> (Vec<Response>, T) {
    let over = Cell::new(false);
    let again = async || {
        let mut got = Vec::new();
        while !over.get() {
            got.push(send().send().await.unwrap());
        }
        got
    };
    let six = futures_util::future::join_all((0..6).map(|_| again()));
    let happens = async {
        tokio::time::sleep(Duration::from_millis(30)).await;
        let out = happens.await;
        over.set(true);
        out
    };
    let (got, out) = tokio::join!(six, happens);
    (got.into_iter().flatten().filter(|answer| answer.status().is_success()).collect(), out)
}

#[tokio::test]
async fn a_sign_in_under_way_does_not_outlive_the_password() {
    let server = team().await;
    let (bob, visitor) = (server.member("Bob").await, server.visitor());
    let mut current = PASSWORD.to_owned();
    for round in 0..5 {
        let old = json!({ "email": "bob@example.com", "password": current });
        let next = format!("a brand new one {round}");
        let change = json!({ "password": { "current": current, "next": next } });
        let thief = || visitor.request(Method::POST, "/sign-in").json(&old);
        let (opened, _) = meanwhile(thief, bob.patch::<agora_types::Person>("/me", change)).await;
        assert!(!opened.is_empty());
        for answer in opened {
            let session = visitor.with_cookie(answer).await;
            assert_eq!(session.get::<Me>("/me").await.person, None, "round {round}");
        }
        current = next;
    }
}

#[tokio::test]
async fn a_link_or_a_key_under_way_does_not_outlive_the_rights_it_needed() {
    for round in 0..10 {
        let (server, ada, mal, bob) = two_admins().await;
        let (mal_id, for_ada) = (mal.me().await.id, format!("/people/{}/link", ada.me().await.id));
        let ask = || mal.request(Method::POST, &for_ada);
        let gone = async {
            if round % 2 == 0 {
                ada.send(Method::DELETE, &format!("/people/{mal_id}")).await;
            } else {
                let _: Value = ada.patch(&format!("/people/{mal_id}"), json!({ "admin": false })).await;
            }
        };
        let (links, ()) = meanwhile(ask, gone).await;
        assert!(!links.is_empty());
        for link in links {
            let link = link.json::<NewLink>().await.unwrap().path.replace("/join/", "/links/");
            assert_eq!(server.visitor().refused(Method::GET, &link, ()).await.1, "link_expired", "round {round}");
        }

        // A session that someone stole asks for keys while Bob changes his password somewhere else.
        let laptop = server.visitor().sign_in("Bob", PASSWORD).await;
        let change = json!({ "password": { "current": PASSWORD, "next": "another long one" } });
        let ask = || bob.request(Method::POST, "/me/key");
        let (keys, _) = meanwhile(ask, laptop.patch::<Value>("/me", change)).await;
        assert!(!keys.is_empty());
        assert!(!laptop.get::<Me>("/me").await.has_key, "round {round}");
    }
}

#[tokio::test]
async fn a_key_being_checked_is_not_saved_for_someone_who_lost_their_rights() {
    // A model server that takes its time with one key: an admin can be gone before it answers.
    let (asked, go) = (Arc::new(Notify::new()), Arc::new(Notify::new()));
    let (arrived, wait) = (Arc::clone(&asked), Arc::clone(&go));
    let models = async move |headers: HeaderMap| {
        if headers["authorization"] == "Bearer sk-of-mal" {
            arrived.notify_one();
            wait.notified().await;
        }
        axum::Json(json!({ "data": [{ "id": "alpha" }] }))
    };
    let slow = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/v1", slow.local_addr().unwrap());
    tokio::spawn(async {
        axum::serve(slow, axum::Router::new().route("/v1/models", axum::routing::get(models))).await
    });

    for (is_removed, method) in
        [(true, Method::POST), (false, Method::POST), (true, Method::PATCH), (false, Method::PATCH)]
    {
        let (_server, ada, mal, _) = two_admins().await;
        let provider = |key: &str| json!({ "vendor": "custom", "key": key, "baseUrl": url });
        let hers: Provider = ada.post("/providers", provider("sk-of-ada")).await;
        let path = if method == Method::POST { "/providers".into() } else { format!("/providers/{}", hers.id) };
        let saving = tokio::spawn(mal.request(method, &path).json(&provider("sk-of-mal")).send());
        within("the key is being checked", asked.notified()).await;
        let mal = format!("/people/{}", mal.me().await.id);
        let expected = if is_removed {
            ada.send(Method::DELETE, &mal).await;
            (401, "signed_out".into())
        } else {
            let _: Value = ada.patch(&mal, json!({ "admin": false })).await;
            (403, "admins_only".into())
        };
        go.notify_one();
        assert_eq!(refusal(saving.await.unwrap().unwrap()).await, expected, "{path}");
        assert_eq!(ada.get::<Vec<Provider>>("/providers").await, [hers], "{path}");
    }
}

#[tokio::test]
async fn a_stranger_who_keeps_guessing_does_not_keep_the_owner_out() {
    let server = team().await;
    let stranger = async || {
        // From a hundred places at once, or behind a proxy that does not say from where.
        let guess = json!({ "email": "ada@example.com", "password": "not this one" });
        let visitor = server.visitor();
        let guesses = (0..100).map(|_| visitor.refused(Method::POST, "/sign-in", &guess));
        futures_util::future::join_all(guesses).await;
    };
    let laptop = server.visitor().sign_in("Ada", PASSWORD).await;
    laptop.send(Method::POST, "/sign-out").await;
    stranger().await;
    let right = json!({ "email": "ada@example.com", "password": PASSWORD });
    let new_browser = server.visitor().refused(Method::POST, "/sign-in", &right).await;
    assert_eq!(new_browser, (429, "too_many_attempts".into()), "it stops the guessing");
    let laptop = laptop.sign_in("Ada", PASSWORD).await;

    // Whoever took this browser cannot guess for ever either, and takes nothing from the others.
    let phone = server.person();
    for expected in [[401; 8].as_slice(), &[429]].concat() {
        let guess = json!({ "email": "ada@example.com", "password": "not this one" });
        assert_eq!(laptop.refused(Method::POST, "/sign-in", guess).await.0, expected);
    }
    // It is worth something with the current password alone, and the browser that chooses a new one has it.
    let change = json!({ "password": { "current": PASSWORD, "next": "another long one" } });
    let phone = phone.with_cookie(phone.request(Method::PATCH, "/me").json(&change).send().await.unwrap()).await;
    let next = json!({ "email": "ada@example.com", "password": "another long one" });
    assert_eq!(laptop.refused(Method::POST, "/sign-in", &next).await.0, 429);
    phone.sign_in("Ada", "another long one").await;
}

#[tokio::test]
async fn a_proxy_that_does_not_say_who_calls_keeps_nobody_out() {
    let server = team().await;
    let visitor = server.visitor();
    let guess = json!({ "email": "nobody@example.com", "password": "not this one" });
    for _ in 0..41 {
        assert_eq!(visitor.refused(Method::POST, "/sign-in", &guess).await.0, 401);
    }
    visitor.sign_in("Ada", PASSWORD).await;
}

#[tokio::test]
async fn one_link_brings_a_whole_team_until_there_is_a_new_one() {
    let server = team().await;
    let ada = server.person();
    let first: NewLink = ada.post("/people/link", json!({})).await;
    let link = first.path.replace("/join/", "/links/");
    let visitor = server.visitor();
    assert_eq!(visitor.get::<LinkInfo>(&link).await, LinkInfo { person: None });
    for (body, code) in [
        (json!({ "name": "Bob", "email": "bob@example.com", "password": "short" }), "password_too_short"),
        (json!({ "name": "Bob", "email": "bob@example.com", "password": "a".repeat(201) }), "password_too_long"),
        (json!({ "email": "bob@example.com", "password": PASSWORD }), "name_required"),
        (json!({ "name": "é".repeat(81), "email": "bob@example.com", "password": PASSWORD }), "name_too_long"),
        (json!({ "name": "\u{1b}[31mBob\u{202e}", "email": "bob@example.com", "password": PASSWORD }), "name_invalid"),
        (json!({ "name": "Bob", "password": PASSWORD }), "email_invalid"),
    ] {
        assert_eq!(visitor.refused(Method::POST, &link, body).await, (400, code.into()));
    }
    let bob = visitor.join(&first.path, "Bob").await;
    let eve = visitor.join(&first.path, "Eve").await;
    assert!(!bob.me().await.admin && !eve.me().await.admin);
    let again = json!({ "name": "Mallory", "email": "BOB@example.com", "password": PASSWORD });
    assert_eq!(visitor.refused(Method::POST, &link, again).await, (409, "email_taken".into()));

    let second: NewLink = ada.post("/people/link", json!({})).await;
    assert_eq!(visitor.refused(Method::GET, &link, ()).await, (404, "link_expired".into()));
    assert_eq!(visitor.refused(Method::POST, "/links/guess", json!({ "password": PASSWORD })).await.1, "link_expired");

    // Someone who was removed comes back as the same person, by a link that they did not know.
    let id = bob.me().await.id;
    let _: Settings = bob.patch("/settings", json!({ "about": "I leave in June.", "locale": "fr" })).await;
    let promoted: agora_types::Person = ada.patch(&format!("/people/{id}"), json!({ "admin": true })).await;
    assert!(promoted.admin && bob.me().await.admin);
    ada.send(Method::DELETE, &format!("/people/{id}")).await;
    assert_eq!(bob.refused(Method::GET, "/questions", ()).await, (401, "signed_out".into()));
    let known = json!({ "email": "bob@example.com", "password": PASSWORD });
    assert_eq!(visitor.refused(Method::POST, "/sign-in", known).await, (401, "wrong_credentials".into()));
    let kept = second.path.replace("/join/", "/links/");
    assert_eq!(visitor.refused(Method::GET, &kept, ()).await.1, "link_expired");
    let back = server.member("Bob").await;
    // Anyone may give that address: what the person wrote for themselves is gone.
    let bare: Settings = back.get("/settings").await;
    assert_eq!((bare.about.as_str(), bare.locale), ("", None));
    let back = back.me().await;
    assert_eq!((back.id, back.admin), (id, false));

    let ada_id = ada.me().await.id;
    for (method, body) in [(Method::DELETE, Value::Null), (Method::PATCH, json!({ "admin": false }))] {
        let refused = ada.refused(method, &format!("/people/{ada_id}"), body).await;
        assert_eq!(refused, (409, "last_admin".into()));
    }
}

/// A server with two admins, Ada and Mal, and a member, Bob.
async fn two_admins() -> (Server, common::Person, common::Person, common::Person) {
    let server = team().await;
    let (ada, mal, bob) = (server.person(), server.member("Mal").await, server.member("Bob").await);
    let _: agora_types::Person = ada.patch(&format!("/people/{}", mal.me().await.id), json!({ "admin": true })).await;
    (server, ada, mal, bob)
}

#[tokio::test]
async fn an_admin_who_leaves_takes_no_link_along() {
    for how in ["removed", "demoted", "a new password"] {
        let (server, ada, mal, bob) = two_admins().await;
        let (mal_id, bob_id) = (mal.me().await.id, bob.me().await.id);
        let mut links = Vec::new();
        for path in
            [format!("/people/{}/link", ada.me().await.id), format!("/people/{bob_id}/link"), "/people/link".into()]
        {
            let link: NewLink = mal.post(&path, json!({})).await;
            links.push(link.path.replace("/join/", "/links/"));
        }
        match how {
            "removed" => ada.send(Method::DELETE, &format!("/people/{mal_id}")).await,
            "demoted" => drop(ada.patch::<Value>(&format!("/people/{mal_id}"), json!({ "admin": false })).await),
            // Someone else was in this account.
            _ => {
                let next = json!({ "password": { "current": PASSWORD, "next": "another long one" } });
                drop(mal.patch::<Value>("/me", next).await);
            }
        }
        for link in &links {
            let used = server.visitor().refused(Method::POST, link, json!({ "password": "mallory was here" })).await;
            assert_eq!(used, (404, "link_expired".into()), "{how}");
        }
        // Someone who manages nothing takes nobody's link away.
        let team: NewLink = ada.post("/people/link", json!({})).await;
        let next = json!({ "password": { "current": PASSWORD, "next": "another long one" } });
        let _: Value = bob.patch("/me", next).await;
        server.visitor().join(&team.path, "Eve").await;
    }
}

#[tokio::test]
async fn a_request_that_waits_for_a_removal_does_not_outlive_it() {
    let (_server, ada, mal, bob) = two_admins().await;
    let bob_id = bob.me().await.id;
    let models = Models::new(silent).await;
    ada.hire(&models, ["Alpha", "Beta"]).await;
    // The head arrives, and the body once the person is gone.
    let begin = |person: &common::Person, method: Method, path: &str, body: Value| {
        let (go, gone) = tokio::sync::oneshot::channel::<()>();
        let body = body.to_string();
        let (first, rest) = body.split_at(1);
        let chunks = [first.to_owned(), rest.to_owned()].map(Ok::<_, std::io::Error>);
        let [first, rest] = chunks;
        let rest = async move {
            let _ = gone.await;
            rest
        };
        let body = futures_util::stream::iter([first]).chain(futures_util::stream::once(rest));
        let request = person.request(method, path).header("content-type", "application/json");
        (go, tokio::spawn(request.body(reqwest::Body::wrap_stream(body)).send()))
    };
    let promote = begin(&mal, Method::PATCH, &format!("/people/{bob_id}"), json!({ "admin": true }));
    let ask = begin(&mal, Method::POST, "/questions", json!({ "title": "Still here?" }));
    let demoted = begin(&bob, Method::POST, "/questions", json!({ "title": "Bob is still here" }));
    tokio::time::sleep(Duration::from_millis(200)).await;
    ada.send(Method::DELETE, &format!("/people/{}", mal.me().await.id)).await;
    for (go, answer) in [promote, ask] {
        go.send(()).unwrap();
        let refused = refusal(within("an answer", answer).await.unwrap().unwrap()).await;
        assert_eq!(refused, (401, "signed_out".into()));
    }
    demoted.0.send(()).unwrap();
    assert_eq!(within("an answer", demoted.1).await.unwrap().unwrap().status(), 200, "a slow one is served");
    assert!(!bob.me().await.admin);
    assert_eq!(ada.questions("").await.len(), 1);
}

#[tokio::test]
async fn a_new_password_signs_the_other_devices_and_the_tools_out() {
    let server = team().await;
    let laptop = server.member("Bob").await;
    let phone = server.visitor().sign_in("Bob", PASSWORD).await;
    let ping = json!({ "jsonrpc": "2.0", "id": 1, "method": "ping" });
    let tool = async |key: &NewKey| {
        let request = server.visitor().request(Method::POST, "/mcp").header("x-agora-key", &key.key).json(&ping);
        request.send().await.unwrap().status().as_u16()
    };
    let first: NewKey = laptop.post("/me/key", json!({})).await;
    assert_eq!(tool(&first).await, 200);
    let change =
        |current: &str| json!({ "name": "Bobby", "password": { "current": current, "next": "another long one" } });
    assert_eq!(laptop.refused(Method::PATCH, "/me", change("not it")).await, (400, "wrong_password".into()));
    assert_eq!(laptop.me().await.name, "Bob", "all of it or nothing");
    let changed: agora_types::Person = laptop.patch("/me", change(PASSWORD)).await;
    assert_eq!((changed.name.as_str(), laptop.me().await.name.as_str()), ("Bobby", "Bobby"));
    assert_eq!(phone.refused(Method::GET, "/questions", ()).await.0, 401);
    assert_eq!((tool(&first).await, laptop.get::<Me>("/me").await.has_key), (401, false));
    let second: NewKey = laptop.post("/me/key", json!({})).await;

    // Forgotten: an admin gives a link, which works once.
    let link: NewLink = server.person().post(&format!("/people/{}/link", changed.id), json!({})).await;
    let link = link.path.replace("/join/", "/links/");
    let visitor = server.visitor();
    let shown: LinkInfo = visitor.get(&link).await;
    assert_eq!(shown.person.map(|person| person.email).as_deref(), Some("bob@example.com"));
    let third = visitor.request(Method::POST, &link).json(&json!({ "password": "a third long one" })).send();
    let tablet = visitor.with_cookie(third.await.unwrap()).await;
    assert_eq!(tablet.me().await.id, changed.id);
    assert_eq!(laptop.refused(Method::GET, "/questions", ()).await.0, 401);
    assert_eq!((tool(&second).await, tablet.get::<Me>("/me").await.has_key), (401, false));
    assert_eq!(visitor.refused(Method::POST, &link, json!({ "password": PASSWORD })).await.1, "link_expired");
    let second = json!({ "email": "bob@example.com", "password": "another long one" });
    assert_eq!(visitor.refused(Method::POST, "/sign-in", second).await.0, 401);
    visitor.sign_in("Bob", "a third long one").await;
}

#[tokio::test]
async fn an_open_tab_goes_silent_with_its_session() {
    let server = team().await;
    let ada = server.person();
    let bob = server.member("Bob").await;
    let (mut hers, mut his) = (ada.live().await, bob.live().await);
    let _: Settings = ada.patch("/settings", json!({ "rounds": 2 })).await;
    his.until("the change", |event| (event == Event::Settings).then_some(())).await;
    ada.send(Method::DELETE, &format!("/people/{}", bob.me().await.id)).await;
    let _: Settings = ada.patch("/settings", json!({ "rounds": 4 })).await;
    let after = within("the end of the stream", async {
        let mut heard = Vec::new();
        while let Some(event) = his.next().await {
            heard.push(event);
        }
        heard
    });
    assert!(!after.await.contains(&Event::Settings), "nothing that came later");
    hers.until("the news", |event| (event == Event::People).then_some(())).await;
    hers.until("the change after it", |event| (event == Event::Settings).then_some(())).await;

    let phone = server.visitor().sign_in("Ada", PASSWORD).await;
    let mut tab = phone.live().await;
    phone.send(Method::POST, "/sign-out").await;
    within("the tab of a session that is over", async { while tab.next().await.is_some() {} }).await;
    let _: Settings = ada.patch("/settings", json!({ "rounds": 3 })).await;
    hers.until("she still hears it here", |event| (event == Event::Settings).then_some(())).await;
}

#[tokio::test]
async fn everyone_has_their_own_language_and_words_and_shares_the_rounds() {
    let models = Models::new(debating).await;
    let server = team().await;
    let (ada, bob) = (server.person(), server.member("Bob").await);
    ada.hire(&models, ["Alpha", "Beta"]).await;
    let _: Settings = ada.patch("/settings", json!({ "locale": "fr", "about": "I sell bikes.", "rounds": 2 })).await;
    let about = json!({ "about": "I fix boilers.", "rounds": 5 });
    assert_eq!(bob.refused(Method::PATCH, "/settings", &about).await, (403, "admins_only".into()));
    assert_eq!(bob.get::<Settings>("/settings").await.about, "", "all of it or nothing");
    let his: Settings = bob.patch("/settings", json!({ "about": "I fix boilers." })).await;
    assert_eq!(his, Settings { locale: None, rounds: 2, about: "I fix boilers.".into() });
    assert_eq!(ada.get::<Settings>("/settings").await.about, "I sell bikes.");

    // The models hear of whoever starts the debate, even on somebody else's question.
    let id = ada.ask("Which database?").await.summary.id;
    let first = ada.settled(&id).await;
    let mut calls = models.calls().len();
    assert!(models.calls().iter().all(|call| call.prompt.contains("I sell bikes.")));
    let _: Debate = bob.post(&format!("/questions/{id}/debates"), json!({})).await;
    let second = bob.settled(&id).await;
    let after = models.calls().split_off(calls);
    calls = after.len();
    assert!(calls > 0 && after.iter().all(|c| c.prompt.contains("I fix boilers.") && !c.prompt.contains("bikes")));
    let asked = |question: &Question| question.debates.iter().map(|d| d.asked_by.clone().unwrap()).collect::<Vec<_>>();
    let (ada_id, bob_id) = (ada.me().await.id, bob.me().await.id);
    assert_eq!((asked(&first), asked(&second)), (vec![ada_id.clone()], vec![ada_id, bob_id]));

    // Each one reads the same page in their language, with the names.
    let page = async |person: &common::Person| {
        let file = person.request(Method::GET, "/questions/1/export?format=md").send().await.unwrap();
        file.text().await.unwrap()
    };
    let (french, english) = (page(&ada).await, page(&bob).await);
    assert!(french.contains("par Ada.") && french.contains("Lancé par Bob."), "{french}");
    assert!(english.contains(" by Ada.") && english.contains("Started by Bob."), "{english}");
}

#[tokio::test]
async fn what_each_one_does_keeps_their_name() {
    let models = Models::new(silent).await;
    let server = team().await;
    let (ada, bob) = (server.person(), server.member("Bob").await);
    let (ada_id, bob_id) = (ada.me().await.id, bob.me().await.id);
    ada.hire(&models, ["Alpha", "Beta"]).await;

    let asked = bob.ask("Which database?").await;
    assert_eq!(asked.summary.asked_by.as_ref(), Some(&bob_id));
    ada.send(Method::POST, &format!("/debates/{}/stop", asked.debates[0].id)).await;
    let decided: Question = ada.put("/questions/1/decision", json!({ "text": "Neither." })).await;
    assert_eq!((decided.decided_by.as_ref(), decided.debates[0].stopped_by.as_ref()), (Some(&ada_id), Some(&ada_id)));
    assert_eq!(decided.debates[0].asked_by.as_ref(), Some(&bob_id));
    let decided: Question = bob.put("/questions/1/decision", json!({ "text": "Both." })).await;
    assert_eq!(decided.decided_by.as_ref(), Some(&bob_id));

    // Deleting stops the debate, in the same name.
    let _: Debate = ada.post("/questions/1/debates", json!({})).await;
    bob.send(Method::DELETE, "/questions/1").await;
    ada.send(Method::DELETE, "/questions/1").await;
    let deleted = ada.question("1").await;
    assert_eq!(deleted.summary.deleted_by.as_ref(), Some(&bob_id), "the first who did");
    assert_eq!(deleted.debates[1].stopped_by.as_ref(), Some(&bob_id));

    // The name stays when the person goes.
    ada.send(Method::DELETE, &format!("/people/{bob_id}")).await;
    let page = ada.request(Method::GET, "/questions/1/export?format=md").send().await.unwrap().text().await.unwrap();
    let day = page.split("asked on ").nth(1).unwrap().split(' ').next().unwrap();
    for said in [
        "asked on {} by Bob.",
        "Deleted on {} by Bob.",
        "Decided on {} by Bob.",
        "Ada stopped it at round 1 of 3",
        "Started by Ada.",
    ] {
        assert!(page.contains(&said.replace("{}", day)), "{said} in {page}");
    }
    let restored: Question = ada.post("/questions/1/restore", json!({})).await;
    assert_eq!((restored.summary.deleted_by, restored.summary.asked_by), (None, Some(bob_id)));
    let reopened = ada.request(Method::DELETE, "/questions/1/decision").send().await.unwrap();
    assert_eq!(reopened.json::<Question>().await.unwrap().decided_by, None);
    let people: Vec<agora_types::Person> = ada.get("/people").await;
    assert_eq!(
        people.iter().map(|p| (p.name.as_str(), p.removed)).collect::<Vec<_>>(),
        [("Ada", false), ("Bob", true)]
    );
}

#[tokio::test]
async fn a_tool_acts_in_the_name_of_whose_key_it_has() {
    let models = Models::new(silent).await;
    let server = team().await;
    let bob = server.member("Bob").await;
    server.person().hire(&models, ["Alpha", "Beta"]).await;
    let NewKey { key } = bob.post("/me/key", json!({})).await;
    assert!(key.starts_with("agora_") && bob.get::<Me>("/me").await.has_key);

    let call = |name: &str, arguments: Value| json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": name, "arguments": arguments } });
    let visitor = server.visitor();
    let send =
        |key: &str, body: Value| visitor.request(Method::POST, "/mcp").header("x-agora-key", key).json(&body).send();
    let say = async |key: &str, body: Value| {
        let answer: Value = send(key, body).await.unwrap().json().await.unwrap();
        assert_eq!(answer["result"]["isError"], false, "{answer}");
        answer["result"]["content"][0]["text"].as_str().unwrap().to_owned()
    };
    say(&key, call("ask", json!({ "question": "Which database?" }))).await;
    let bob_id = bob.me().await.id;
    assert_eq!(bob.question("1").await.summary.asked_by.as_ref(), Some(&bob_id));
    say(&key, call("decide", json!({ "question": 1, "text": "Neither." }))).await;
    say(&key, call("stop_debate", json!({ "question": 1 }))).await;
    let question = bob.question("1").await;
    assert_eq!((question.decided_by.as_ref(), question.debates[0].stopped_by.as_ref()), (Some(&bob_id), Some(&bob_id)));
    let page = say(&key, call("read_question", json!({ "question": 1 }))).await;
    assert!(page.contains(" by Bob.") && page.contains("Bob stopped it at round 1"), "{page}");
    say(&key, call("delete_question", json!({ "question": 1 }))).await;
    let listed: Value =
        serde_json::from_str(&say(&key, call("list_questions", json!({ "deleted": true }))).await).unwrap();
    assert_eq!((&listed[0]["askedBy"], &listed[0]["deletedBy"]), (&json!("Bob"), &json!("Bob")));

    // A key is for MCP alone, and a wrong one is not made up for by a session.
    let rest = visitor.request(Method::GET, "/questions").header("x-agora-key", &key).send().await.unwrap();
    assert_eq!(refusal(rest).await, (401, "signed_out".into()));
    let wrong = bob.request(Method::POST, "/mcp").header("x-agora-key", "agora_wrong").json(&call("ask", json!({})));
    assert_eq!(refusal(wrong.send().await.unwrap()).await, (401, "key_refused".into()));

    let NewKey { key: second } = bob.post("/me/key", json!({})).await;
    let ping = || json!({ "jsonrpc": "2.0", "id": 1, "method": "ping" });
    assert_eq!(send(&key, ping()).await.unwrap().status(), 401, "a new one replaces the one before");
    assert_eq!(send(&second, ping()).await.unwrap().status(), 200);
    // Someone who is sent away while their tool waits for a result does not get it.
    say(&second, call("restore_question", json!({ "question": 1 }))).await;
    say(&second, call("run_again", json!({ "question": 1 }))).await;
    let waiting = tokio::spawn(send(&second, call("wait_for_result", json!({ "question": 1 }))));
    tokio::time::sleep(Duration::from_millis(100)).await;
    server.person().send(Method::DELETE, &format!("/people/{bob_id}")).await;
    let answer: Value = within("the end of the wait", waiting).await.unwrap().unwrap().json().await.unwrap();
    // Refused at the door when the machine is so slow that they are gone before it got there.
    let refused = answer["result"]["isError"] == true || answer["error"]["code"] == "key_refused";
    assert!(refused && !answer.to_string().contains("Which database"), "{answer}");
    assert_eq!(send(&second, ping()).await.unwrap().status(), 401);
}

/// The real program, with every tool of the vendors out of reach.
struct Agora {
    program: std::process::Child,
    link: Option<String>,
    said: String,
}

fn agora(data: &Path) -> Command {
    let mut command = Command::new(env!("CARGO_BIN_EXE_agora"));
    command.env_clear().env("HOME", data).env("PATH", "/usr/bin:/bin").env("AGORA_DATA_DIR", data.join("data"));
    for name in ["CLAUDE", "CODEX", "GEMINI", "MUSE", "GROK"] {
        command.env(format!("AGORA_{name}_BIN"), "/nowhere");
    }
    command
}

impl Agora {
    fn start(data: &Path, port: u16) -> Self {
        let log = fs::OpenOptions::new().append(true).create(true).open(data.join("log")).unwrap();
        let mut command = agora(data);
        command.args(["--host-name", NAME, "--port", &port.to_string()]).env("AGORA_LOG", "trace");
        let mut program = command.stdout(Stdio::piped()).stderr(log).spawn().unwrap();
        let mut said = String::new();
        for line in BufReader::new(program.stdout.take().unwrap()).lines() {
            said += &format!("{}\n", line.unwrap());
            if said.contains("Ctrl+C") {
                break;
            }
        }
        let mut addresses = said.lines().filter_map(|line| line.trim().strip_prefix(NAME));
        let link = addresses.find(|path| path.starts_with("/join/"));
        Self { program, link: link.map(str::to_owned), said }
    }
}

impl Drop for Agora {
    fn drop(&mut self) {
        let _ = self.program.kill();
        let _ = self.program.wait();
    }
}

#[tokio::test]
async fn whoever_has_a_terminal_on_the_server_lets_people_in_and_no_secret_is_written_down() {
    let dir = tempfile::tempdir().unwrap();
    let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let link = |arguments: &[&str]| {
        let ran = agora(dir.path()).args(["--host-name", NAME, "link"]).args(arguments).output().unwrap();
        (String::from_utf8(ran.stdout).unwrap().trim().replace(NAME, ""), String::from_utf8(ran.stderr).unwrap())
    };
    assert!(link(&[]).1.contains("start Agora first") && !dir.path().join("data").exists());

    let first = Agora::start(dir.path(), port).link.clone().expect("a link for the first account");
    let running = Agora::start(dir.path(), port);
    let second = running.link.clone().expect("another one at each start");
    let visitor =
        common::Person::new(&format!("http://127.0.0.1:{port}"), HeaderMap::from_iter([(HOST, NAME.parse().unwrap())]));
    eventually("it answers", async || visitor.http.get(&visitor.url).send().await.ok()).await;
    assert!(visitor.get::<Me>("/me").await.empty);
    assert_eq!(visitor.refused(Method::GET, &first.replace("/join/", "/links/"), ()).await.1, "link_expired");
    let ada = visitor.join(&second, "Ada").await;
    assert!(ada.me().await.admin && !visitor.get::<Me>("/me").await.empty);

    // While it runs.
    let (another, said) = link(&[]);
    assert!(said.contains("the account of an admin"), "{said}");
    let zoe = visitor.join(&another, "Zoe").await;
    assert!(zoe.me().await.admin);
    let (forgotten, said) = link(&["ADA@example.com"]);
    assert!(said.contains("gives Ada a new password"), "{said}");
    let chosen = json!({ "password": "a brand new password" });
    let path = forgotten.replace("/join/", "/links/");
    let back = visitor.with_cookie(visitor.request(Method::POST, &path).json(&chosen).send().await.unwrap()).await;
    assert_eq!(back.me().await.name, "Ada");
    assert_eq!(ada.refused(Method::GET, "/people", ()).await.0, 401);
    let (nothing, said) = link(&["nobody@example.com"]);
    assert!(nothing.is_empty() && said.contains("nobody with the address"), "{said}");

    let team: NewLink = back.post("/people/link", json!({})).await;
    let NewKey { key } = back.post("/me/key", json!({})).await;
    let ping = json!({ "jsonrpc": "2.0", "id": 1, "method": "ping" });
    let tool = visitor.request(Method::POST, "/mcp").header("x-agora-key", &key).json(&ping).send().await.unwrap();
    assert_eq!(tool.status(), 200);
    drop(running);
    let again = Agora::start(dir.path(), port);
    assert!(again.link.is_none() && again.said.contains("People sign in."), "{}", again.said);

    let mut written = fs::read(dir.path().join("log")).unwrap();
    assert!(written.len() > 1000, "the log is there");
    for file in fs::read_dir(dir.path().join("data")).unwrap() {
        written.extend(fs::read(file.unwrap().path()).unwrap());
    }
    let is_written = |text: &str| written.windows(text.len()).any(|bytes| bytes == text.as_bytes());
    assert!(is_written("ada@example.com"), "the search itself works");
    let token = |link: &str| link.replace("/join/", "");
    let secrets = [token(&first), token(&second), token(&another), token(&forgotten), token(&team.path), key];
    let cookies = back.cookie();
    let cookies: Vec<_> = cookies.split("; ").map(|cookie| cookie.split_once('=').unwrap().1).collect();
    assert_eq!(cookies.len(), 2);
    for secret in secrets.iter().map(String::as_str).chain([PASSWORD, "a brand new password"]).chain(cookies) {
        assert!(secret.len() > 10 && !is_written(secret), "{secret}");
    }
}
