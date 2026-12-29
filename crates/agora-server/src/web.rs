//! The web app, embedded in the binary.

use axum::http::header::{CACHE_CONTROL, CONTENT_TYPE};
use axum::http::{Method, StatusCode, Uri};
use axum::response::{Html, IntoResponse, Response};
use rust_embed::Embed;

/// The static export of `web/`. Read from the disk in debug builds.
#[derive(Embed)]
#[folder = "../../web/out"]
#[allow_missing = true]
struct Files;

const PAGE: &str = "index.html";
/// Next.js puts a hash of the content in the name of everything under this folder.
const HASHED: &str = "_next/";

/// Serves a file of the app, or its page for any other path: the web app routes itself.
pub async fn serve(method: Method, uri: Uri) -> Response {
    if !matches!(method, Method::GET | Method::HEAD) {
        return StatusCode::METHOD_NOT_ALLOWED.into_response();
    }
    let path = uri.path().trim_start_matches('/');
    if let Some(file) = Files::get(path) {
        let cache = if path.starts_with(HASHED) { "public, max-age=31536000, immutable" } else { "no-cache" };
        return ([(CACHE_CONTROL, cache), (CONTENT_TYPE, &content_type(path))], file.data).into_response();
    }
    // A tab opened before an update asks for files that are gone: a page in their place would only confuse it.
    if path.starts_with(HASHED) {
        return StatusCode::NOT_FOUND.into_response();
    }
    match Files::get(PAGE) {
        Some(page) => ([(CACHE_CONTROL, "no-cache"), (CONTENT_TYPE, &content_type(PAGE))], page.data).into_response(),
        None => (StatusCode::SERVICE_UNAVAILABLE, Html(NOT_BUILT)).into_response(),
    }
}

fn content_type(path: &str) -> String {
    let mime = mime_guess::from_path(path).first_or_octet_stream();
    let is_text = mime.type_() == "text" || matches!(mime.subtype().as_str(), "javascript" | "json" | "svg");
    if is_text { format!("{mime}; charset=utf-8") } else { mime.to_string() }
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
