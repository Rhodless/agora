//! The web app, embedded in the binary.

use std::borrow::Cow;
use std::fmt::Write;

use agora_store::Error;
use axum::http::header::{CACHE_CONTROL, CONTENT_TYPE, ETAG, IF_NONE_MATCH};
use axum::http::{HeaderMap, Method, StatusCode, Uri};
use axum::response::{Html, IntoResponse, Response};
use rust_embed::Embed;

use crate::error::Failure;

/// The static export of `web/`. Read from the disk in debug builds.
#[derive(Embed)]
#[folder = "../../web/out"]
#[allow_missing = true]
struct Files;

const PAGE: &str = "index.html";
/// Next.js puts a hash of the content in the name of everything under this folder.
const HASHED: &str = "_next/";

/// Serves a file of the app, or its page for any other path: the web app routes itself.
pub async fn serve(method: Method, uri: Uri, headers: HeaderMap) -> Response {
    let path = uri.path().trim_start_matches('/');
    // The one address under /api that the router lets through.
    if path == "api/" {
        return Failure(Error::not_found("route_not_found")).into_response();
    }
    if !matches!(method, Method::GET | Method::HEAD) {
        return StatusCode::METHOD_NOT_ALLOWED.into_response();
    }
    if let Some(file) = Files::get(path) {
        return respond(path, file.data, &file.metadata.sha256_hash(), &headers);
    }
    // A tab opened before an update asks for files that are gone: a page in their place would only confuse it.
    if path.starts_with(HASHED) {
        return StatusCode::NOT_FOUND.into_response();
    }
    match Files::get(PAGE) {
        Some(page) => respond(PAGE, page.data, &page.metadata.sha256_hash(), &headers),
        None => (StatusCode::SERVICE_UNAVAILABLE, Html(NOT_BUILT)).into_response(),
    }
}

fn respond(path: &str, data: Cow<'static, [u8]>, hash: &[u8; 32], headers: &HeaderMap) -> Response {
    let etag = etag(hash);
    let cache = if path.starts_with(HASHED) { "public, max-age=31536000, immutable" } else { "no-cache" };
    let common = [(CACHE_CONTROL, cache.to_owned()), (ETAG, etag.clone())];
    let known = headers.get(IF_NONE_MATCH).and_then(|v| v.to_str().ok());
    if known.is_some_and(|tags| tags.split(',').any(|t| t.trim().trim_start_matches("W/") == etag)) {
        return (StatusCode::NOT_MODIFIED, common).into_response();
    }
    (common, [(CONTENT_TYPE, content_type(path))], data).into_response()
}

fn etag(hash: &[u8; 32]) -> String {
    let mut tag = String::from("\"");
    for byte in &hash[..16] {
        let _ = write!(tag, "{byte:02x}"); // Writing to a string cannot fail.
    }
    tag + "\""
}

fn content_type(path: &str) -> String {
    let mime = mime_guess::from_path(path).first_or_octet_stream();
    let text = mime.type_() == "text" || matches!(mime.subtype().as_str(), "javascript" | "json");
    if text { format!("{mime}; charset=utf-8") } else { mime.to_string() }
}

const NOT_BUILT: &str = "<!DOCTYPE html>
<html lang=\"en\">
<meta charset=\"utf-8\">
<title>Agora</title>
<p>The server is running, but the web app is not built.
<p>Run <code>bun install && bun run build</code> in the <code>web</code> folder, then reload this page.
<p>A release build embeds the web app: build it first, then the server.
</html>
";

#[cfg(test)]
mod tests {
    use super::*;

    fn send(path: &str, headers: &HeaderMap) -> Response {
        respond(path, Cow::Borrowed(b"x"), &[7; 32], headers)
    }

    #[test]
    fn only_hashed_files_are_kept_forever() {
        let none = HeaderMap::new();
        let chunk = send("_next/static/a.js", &none);
        assert!(chunk.headers()[CACHE_CONTROL].to_str().unwrap().contains("immutable"));
        assert_eq!(chunk.headers()[CONTENT_TYPE], "text/javascript; charset=utf-8");
        assert_eq!(send(PAGE, &none).headers()[CACHE_CONTROL], "no-cache");
    }

    #[test]
    fn a_known_file_is_not_sent_again() {
        let tag = etag(&[7; 32]);
        let known = HeaderMap::from_iter([(IF_NONE_MATCH, format!("\"other\", W/{tag}").parse().unwrap())]);
        assert_eq!(send(PAGE, &known).status(), StatusCode::NOT_MODIFIED);
        let other = HeaderMap::from_iter([(IF_NONE_MATCH, "\"other\"".parse().unwrap())]);
        assert_eq!(send(PAGE, &other).status(), StatusCode::OK);
    }
}
