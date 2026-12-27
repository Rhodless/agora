//! Who may call. There is no account: the data is private because only this machine is answered, and because the pages of
//! other sites, which the browser of this machine runs too, can neither read nor start anything.

use std::net::IpAddr;
use std::panic::resume_unwind;

use agora_store::{Error, Result};
use axum::extract::{Request, State};
use axum::http::header::{HOST, ORIGIN};
use axum::http::uri::Authority;
use axum::http::{HeaderMap, Uri};
use axum::middleware::Next;
use axum::response::Response;
use tokio::sync::watch;
use tokio::task::JoinHandle;
use tracing::Instrument;

use crate::App;
use crate::error::Failure;

/// The addresses a request went through. Each proxy adds the one it was called from.
const FORWARDED_FOR: &str = "x-forwarded-for";
/// The host in the address bar, when a proxy such as the one of `next dev` rewrites `Host`. A page of another site cannot
/// set it without our consent.
const FORWARDED_HOST: &str = "x-forwarded-host";

/// Stands in front of every route.
pub async fn guard(State(app): State<App>, mut req: Request, next: Next) -> Result<Response, Failure> {
    check(req.headers(), req.uri().path(), app.allow_open)?;
    let (_here, caller) = watch::channel(());
    req.extensions_mut().insert(Caller(caller));
    // A client that leaves must not cut a handler between two writes: the work goes on without it.
    Ok(finished(tokio::spawn(next.run(req).instrument(tracing::Span::current()))).await)
}

fn check(headers: &HeaderMap, path: &str, allow_open: bool) -> Result<()> {
    let hosts: Vec<_> = headers.get_all(HOST).iter().chain(headers.get_all(FORWARDED_HOST)).collect();
    let hosts: Vec<_> = hosts.into_iter().map(|host| host.to_str().unwrap_or_default()).collect();
    if hosts.is_empty() || !hosts.iter().all(|host| is_ours(host, allow_open)) {
        return Err(Error::forbidden("unknown_host"));
    }
    // A tunnel or a proxy put in front of a server started for this machine alone.
    let here = |ip: &str| ip.trim().parse().is_ok_and(|ip: IpAddr| ip.to_canonical().is_loopback());
    let mut callers = headers.get_all(FORWARDED_FOR).iter();
    if !allow_open && !callers.all(|list| list.to_str().is_ok_and(|list| list.split(',').all(here))) {
        return Err(Error::forbidden("open_refused"));
    }
    // Browsers say `Origin` with every write, and with the reads a page of another site makes to see the answer. A
    // sandboxed frame says `null`. A program says nothing.
    let same =
        |origin: &str| authority(origin).is_some_and(|origin| hosts.iter().any(|h| origin.eq_ignore_ascii_case(h)));
    if !headers.get_all(ORIGIN).iter().all(|origin| origin.to_str().is_ok_and(same)) {
        return Err(Error::forbidden("bad_origin"));
    }
    // The reads without an `Origin`: an image, a script or a link to the API. Looking at the models has their tools asked.
    let site = headers.get("sec-fetch-site").map(|site| site.as_bytes());
    if path.starts_with("/api") && !matches!(site, None | Some(b"same-origin" | b"none")) {
        return Err(Error::forbidden("bad_origin"));
    }
    Ok(())
}

/// Whether the server answers to this name. Without this, any site could point its own name at 127.0.0.1, and read
/// everything from the browser of whoever visits it. Nobody can do that with an IP address.
fn is_ours(host: &str, allow_open: bool) -> bool {
    let Ok(host) = host.parse::<Authority>() else { return false };
    let name = host.host().trim_matches(['[', ']']);
    name.eq_ignore_ascii_case("localhost")
        || name.parse().is_ok_and(|ip: IpAddr| allow_open || ip.to_canonical().is_loopback())
}

/// `host:port` of an absolute URL.
fn authority(url: &str) -> Option<String> {
    let url: Uri = url.parse().ok()?;
    url.scheme()?;
    url.authority().map(ToString::to_string)
}

/// Whoever sent the request, for the few handlers that have nothing to finish once they are gone.
#[derive(Clone)]
pub struct Caller(watch::Receiver<()>);

impl Caller {
    /// Drops `work` when the caller leaves before its end.
    pub async fn waits_for<T>(mut self, work: impl Future<Output = Result<T>>) -> Result<T> {
        tokio::select! {
            biased;
            done = work => done,
            // Nothing is ever sent: this ends when `guard` is dropped with the connection. Nobody reads the answer.
            _ = self.0.changed() => Err(Error::not_found("provider_not_found")),
        }
    }
}

/// What a task gives, when nobody aborts it. Dropping this future leaves the task running.
async fn finished<T>(task: JoinHandle<T>) -> T {
    match task.await {
        Ok(out) => out,
        Err(e) => match e.try_into_panic() {
            Ok(panic) => resume_unwind(panic),
            // Only a runtime that is stopping cancels the task, and it drops whoever waits here.
            Err(_) => std::future::pending().await,
        },
    }
}

#[cfg(test)]
mod tests {
    use axum::http::{HeaderName, HeaderValue};

    use super::*;

    /// The code of the refusal, or "" when it goes through.
    fn verdict<const N: usize>(allow_open: bool, path: &str, list: [(&'static str, &'static str); N]) -> String {
        let headers =
            list.into_iter().map(|(k, v)| (HeaderName::from_static(k), HeaderValue::from_static(v))).collect();
        check(&headers, path, allow_open).err().map(|e| e.note.code).unwrap_or_default()
    }

    #[test]
    fn it_only_answers_to_its_own_names() {
        for host in ["localhost:3400", "LOCALHOST", "127.0.0.1", "[::1]:3400"] {
            assert_eq!(verdict(false, "/", [("host", host)]), "", "{host}");
        }
        for host in ["evil.test", "localhost.evil.test", "127.0.0.1.evil.test", "192.168.1.7:3400", "", "a b"] {
            assert_eq!(verdict(false, "/", [("host", host)]), "unknown_host", "{host}");
            let through = [("host", "localhost:3400"), ("x-forwarded-host", host)];
            assert_eq!(verdict(false, "/", through), "unknown_host", "{host}");
        }
        assert_eq!(verdict(false, "/", []), "unknown_host");
        // Opened to the network, it has an address there. A name could still belong to anyone.
        assert_eq!(verdict(true, "/", [("host", "192.168.1.7:3400")]), "");
        assert_eq!(verdict(true, "/", [("host", "evil.test")]), "unknown_host");
    }

    #[test]
    fn a_caller_from_elsewhere_shows_in_what_the_proxy_adds() {
        let through = |list, allow_open| verdict(allow_open, "/", [("host", "localhost"), ("x-forwarded-for", list)]);
        for list in ["127.0.0.1", "::1", "::ffff:127.0.0.1, 127.0.0.1"] {
            assert_eq!(through(list, false), "", "{list}");
        }
        for list in ["203.0.113.9", "203.0.113.9, 127.0.0.1", "192.168.1.7", "unknown", ""] {
            assert_eq!(through(list, false), "open_refused", "{list}");
            assert_eq!(through(list, true), "", "{list}");
        }
    }

    #[test]
    fn a_page_of_another_site_gets_nothing() {
        for allow_open in [false, true] {
            let from = |origin| verdict(allow_open, "/", [("origin", origin), ("host", "localhost:3400")]);
            assert_eq!(from("http://localhost:3400"), "");
            for origin in ["http://localhost:8080", "https://evil.test", "null", "localhost:3400", ""] {
                assert_eq!(from(origin), "bad_origin", "{origin}");
            }
            let read = |path, site| verdict(allow_open, path, [("host", "localhost:3400"), ("sec-fetch-site", site)]);
            for site in ["same-origin", "none"] {
                assert_eq!(read("/api/questions", site), "", "{site}");
            }
            for site in ["cross-site", "same-site"] {
                assert_eq!(read("/api/questions", site), "bad_origin", "{site}");
                assert_eq!(read("/q/12", site), "", "a link to the app may be anywhere");
            }
        }
        let dev =
            [("origin", "http://localhost:3401"), ("host", "localhost:3402"), ("x-forwarded-host", "localhost:3401")];
        assert_eq!(verdict(false, "/api/questions", dev), "");
    }
}
