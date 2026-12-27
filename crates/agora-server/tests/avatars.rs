//! Pictures of people, from the browser that sends one to the tabs that show it.

mod common;

use agora_types::*;
use common::*;
use reqwest::header::{
    CACHE_CONTROL, CONTENT_SECURITY_POLICY, CONTENT_TYPE, HeaderMap, ORIGIN, X_CONTENT_TYPE_OPTIONS,
};
use reqwest::{Method, Response, StatusCode};
use serde_json::json;

const JPEG: &[u8] = b"\xff\xd8\xff\xe0 a portrait";
const WEBP: &[u8] = b"RIFF\x10\0\0\0WEBPVP8 another one";

async fn send(person: &Person, kind: &str, bytes: impl Into<reqwest::Body>) -> Response {
    let request = person.request(Method::PUT, "/me/avatar").header(CONTENT_TYPE, kind);
    request.body(bytes).send().await.unwrap()
}

/// Uploads a picture and returns its address, as the web app would ask for it.
async fn upload(person: &Person, bytes: &'static [u8]) -> String {
    let answer = send(person, "image/webp", bytes).await;
    assert_eq!(answer.status(), StatusCode::OK);
    let user: User = answer.json().await.unwrap();
    user.avatar.expect("an address").strip_prefix("/api").expect("an address of the API").to_owned()
}

async fn see(person: &Person, path: &str) -> (HeaderMap, Vec<u8>) {
    let answer = person.request(Method::GET, path).send().await.unwrap();
    assert_eq!(answer.status(), StatusCode::OK, "{path}");
    (answer.headers().clone(), answer.bytes().await.unwrap().into())
}

#[tokio::test]
async fn a_picture_is_seen_by_the_team_and_by_nobody_else() {
    let server = Server::new().await;
    let ada = server.team().await;
    let (bob, _) = server.colleague(&ada, "Bob", Role::Member).await;
    let mut tab = bob.live().await;

    // Said to be a WebP, and it is not: the bytes decide.
    let first = upload(&ada, JPEG).await;
    tab.until("the others are told", |e| matches!(e, Event::Users).then_some(())).await;
    let shown = bob.get::<Vec<User>>("/users").await.into_iter().find(|u| u.owner).unwrap();
    assert_eq!(shown.avatar, Some(format!("/api{first}")));

    let (headers, bytes) = see(&bob, &first).await;
    assert_eq!(bytes, JPEG);
    assert_eq!(headers[CONTENT_TYPE], "image/jpeg");
    assert_eq!(headers[X_CONTENT_TYPE_OPTIONS], "nosniff");
    assert_eq!(headers.get_all(CONTENT_SECURITY_POLICY).iter().collect::<Vec<_>>(), ["default-src 'none'"]);
    assert_eq!(headers[CACHE_CONTROL], "private, max-age=31536000, immutable");

    let second = upload(&ada, WEBP).await;
    assert_ne!(first, second);
    assert_eq!(see(&bob, &second).await.0[CONTENT_TYPE], "image/webp");
    let (headers, bytes) = see(&bob, &first).await;
    assert_eq!((headers[CACHE_CONTROL].to_str().unwrap(), bytes.as_slice()), ("no-store", WEBP));

    let stranger = server.visitor();
    assert_eq!(stranger.refused(Method::GET, &second, json!({})).await, (401, "signed_out".into()));
    assert_eq!(refusal(send(&stranger, "image/jpeg", JPEG).await).await, (401, "signed_out".into()));
    assert_eq!(stranger.refused(Method::DELETE, "/me/avatar", json!({})).await, (401, "signed_out".into()));
}

#[tokio::test]
async fn everyone_only_changes_their_own_picture() {
    let server = Server::new().await;
    let ada = server.team().await;
    let (bob, bob_id) = server.colleague(&ada, "Bob", Role::Member).await;
    let (hers, his) = (upload(&ada, JPEG).await, upload(&bob, WEBP).await);

    bob.delete("/me/avatar").await;
    assert_eq!(bob.get::<User>("/me").await.avatar, None);
    assert_eq!(ada.refused(Method::GET, &his, json!({})).await, (404, "picture_not_found".into()));
    assert_eq!(see(&bob, &hers).await.1, JPEG, "hers is still there");
    let at_his = ada.request(Method::PUT, &format!("/avatars/{bob_id}")).body(JPEG).send().await.unwrap();
    assert_eq!(at_his.status(), StatusCode::METHOD_NOT_ALLOWED);

    let planted = ada.request(Method::PUT, "/me/avatar").header(ORIGIN, "https://evil.test").body(WEBP);
    assert_eq!(refusal(planted.send().await.unwrap()).await, (403, "bad_origin".into()));
}

#[tokio::test]
async fn only_small_pictures_come_in() {
    let server = Server::new().await;
    let ada = server.solo().await;
    let refused = async |kind: &'static str, bytes: Vec<u8>| refusal(send(&ada, kind, bytes).await).await;
    let svg = br#"<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>"#;
    for (kind, bytes) in [
        ("image/svg+xml", svg.to_vec()),
        ("image/png", svg.to_vec()),
        ("image/gif", b"GIF89a".to_vec()),
        ("image/png", b"<html>".to_vec()),
        ("image/png", vec![]),
    ] {
        assert_eq!(refused(kind, bytes).await, (400, "picture_unsupported".into()), "{kind}");
    }
    let of_size = |size: usize| [JPEG, &vec![0; size - JPEG.len()]].concat();
    assert_eq!(refused("image/jpeg", of_size(1_000_001)).await, (413, "picture_too_large".into()));
    assert_eq!(ada.get::<User>("/me").await.avatar, None);
    assert_eq!(send(&ada, "image/jpeg", of_size(1_000_000)).await.status(), StatusCode::OK);
}
