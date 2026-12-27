//! The web app, embedded in the binary.

use std::borrow::Cow;
use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::io::{self, Write as _};
use std::sync::{Mutex, PoisonError};

use agora_store::Error;
use axum::body::Bytes;
use axum::http::header::{ACCEPT_ENCODING, CACHE_CONTROL, CONTENT_ENCODING, CONTENT_TYPE, ETAG, IF_NONE_MATCH, VARY};
use axum::http::{HeaderMap, Method, StatusCode, Uri};
use axum::response::{Html, IntoResponse, Redirect, Response};
use flate2::{Compression, write::GzEncoder};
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
    // A link built from a public address that ends with a slash. In the page, "//p/1" would be the host "p".
    if uri.path().starts_with("//") && matches!(method, Method::GET | Method::HEAD) {
        return Redirect::permanent(&one_slash(&uri)).into_response();
    }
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

/// Never the address of another site: browsers read a backslash as a slash.
fn one_slash(uri: &Uri) -> String {
    let path = uri.path().trim_start_matches(['/', '\\']);
    uri.query().map_or_else(|| format!("/{path}"), |query| format!("/{path}?{query}"))
}

fn respond(path: &str, data: Cow<'static, [u8]>, hash: &[u8; 32], headers: &HeaderMap) -> Response {
    let etag = etag(hash);
    let cache = if path.starts_with(HASHED) { "public, max-age=31536000, immutable" } else { "no-cache" };
    let common = [(CACHE_CONTROL, cache), (ETAG, etag.as_str()), (VARY, "accept-encoding")];
    let known = headers.get(IF_NONE_MATCH).and_then(|v| v.to_str().ok());
    if known.is_some_and(|tags| tags.split(',').any(|t| t.trim() == etag)) {
        return (StatusCode::NOT_MODIFIED, common).into_response();
    }
    let kind = [(CONTENT_TYPE, content_type(path))];
    if is_text(path) && accepts_gzip(headers) {
        match gzipped(&data, hash) {
            Ok(zipped) => return (common, kind, [(CONTENT_ENCODING, "gzip")], zipped).into_response(),
            Err(e) => tracing::warn!("cannot compress {path}: {e}"),
        }
    }
    (common, kind, data).into_response()
}

fn accepts_gzip(headers: &HeaderMap) -> bool {
    let accepted = headers.get(ACCEPT_ENCODING).and_then(|v| v.to_str().ok()).unwrap_or_default();
    accepted.split(',').any(|coding| {
        let (name, weight) = coding.split_once(';').unwrap_or((coding, ""));
        let refused = weight.trim().strip_prefix("q=").and_then(|q| q.parse::<f32>().ok()) == Some(0.0);
        name.trim().eq_ignore_ascii_case("gzip") && !refused
    })
}

/// Compressed the first time someone asks for it, then kept: by hash, since a debug build sees the files change.
fn gzipped(data: &[u8], hash: &[u8; 32]) -> io::Result<Bytes> {
    static KEPT: Mutex<BTreeMap<[u8; 32], Bytes>> = Mutex::new(BTreeMap::new());
    let kept = || KEPT.lock().unwrap_or_else(PoisonError::into_inner);
    if let Some(zipped) = kept().get(hash) {
        return Ok(zipped.clone());
    }
    // Outside the lock: the files of a first visit are compressed side by side.
    let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
    encoder.write_all(data)?;
    let zipped = Bytes::from(encoder.finish()?);
    kept().insert(*hash, zipped.clone());
    Ok(zipped)
}

/// Weak: the same for a file and its compressed form.
fn etag(hash: &[u8; 32]) -> String {
    let mut tag = String::from("W/\"");
    for byte in &hash[..16] {
        let _ = write!(tag, "{byte:02x}"); // Writing to a string cannot fail.
    }
    tag + "\""
}

fn content_type(path: &str) -> String {
    let mime = mime_guess::from_path(path).first_or_octet_stream();
    if is_text(path) { format!("{mime}; charset=utf-8") } else { mime.to_string() }
}

fn is_text(path: &str) -> bool {
    let mime = mime_guess::from_path(path).first_or_octet_stream();
    mime.type_() == "text" || matches!(mime.subtype().as_str(), "javascript" | "json" | "svg")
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
    fn two_slashes_lead_to_the_same_page_of_this_site() {
        let to = |address: &'static str| one_slash(&Uri::from_static(address));
        assert_eq!(to("//p/1?view=chat"), "/p/1?view=chat");
        assert_eq!(to("///"), "/");
        assert_eq!(to("//\\evil.example/a"), "/evil.example/a");
    }

    #[test]
    fn a_known_file_is_not_sent_again() {
        let tag = etag(&[7; 32]);
        let known = HeaderMap::from_iter([(IF_NONE_MATCH, format!("\"other\", {tag}").parse().unwrap())]);
        assert_eq!(send(PAGE, &known).status(), StatusCode::NOT_MODIFIED);
        let other = HeaderMap::from_iter([(IF_NONE_MATCH, "\"other\"".parse().unwrap())]);
        assert_eq!(send(PAGE, &other).status(), StatusCode::OK);
    }

    #[tokio::test]
    async fn texts_are_compressed_for_those_who_accept_it() {
        let encoding = |path: &str, accepted: &str| {
            let headers = HeaderMap::from_iter([(ACCEPT_ENCODING, accepted.parse().unwrap())]);
            let response = send(path, &headers);
            assert_eq!(response.headers()[VARY], "accept-encoding");
            response.headers().get(CONTENT_ENCODING).map(|v| v.to_str().unwrap().to_owned())
        };
        let gzip = Some("gzip".to_owned());
        assert_eq!(encoding("_next/a.js", "gzip, deflate, br"), gzip);
        assert_eq!(encoding("a.svg", "br;q=1.0, GZIP;q=0.8"), gzip);
        assert_eq!(encoding("_next/a.js", "gzip;q=0, br"), None);
        assert_eq!(encoding("_next/a.js", "identity"), None);
        assert_eq!(encoding("a.png", "gzip"), None);

        // The second answer comes from memory.
        let page = "<p>Agora</p>".repeat(100);
        let accepts = HeaderMap::from_iter([(ACCEPT_ENCODING, "gzip".parse().unwrap())]);
        for _ in 0..2 {
            let response = respond(PAGE, Cow::Owned(page.clone().into_bytes()), &[8; 32], &accepts);
            let body = axum::body::to_bytes(response.into_body(), usize::MAX).await.unwrap();
            assert!(body.len() < page.len() / 5);
            assert_eq!(io::read_to_string(flate2::read::GzDecoder::new(&body[..])).unwrap(), page);
        }
    }
}
