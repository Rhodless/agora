//! Who may call. On one's own computer there is no account: the data is private because only this machine is answered. As
//! soon as others are, people sign in. Everywhere, the pages of other sites, which the same browser runs too, can neither
//! read nor start anything.

use std::net::IpAddr;
use std::panic::resume_unwind;
use std::time::Duration;

use agora_store::{Error, ErrorKind, Result};
use axum::body::{Body, Bytes};
use axum::extract::{MatchedPath, Request, State};
use axum::http::header::{HOST, ORIGIN};
use axum::http::request::Parts;
use axum::http::uri::Authority;
use axum::http::{HeaderMap, Method, Uri};
use axum::middleware::Next;
use axum::response::Response;
use futures_util::StreamExt;
use tokio::task::JoinHandle;
use tracing::Instrument;

use crate::App;
use crate::caller::{Caller, FORWARDED_FOR};
use crate::error::Failure;

/// The host in the address bar, when a proxy such as the one of `next dev` rewrites `Host`. A page of another site cannot
/// set it without our consent.
const FORWARDED_HOST: &str = "x-forwarded-host";

/// Largest body kept. Our longest text takes a third of it, with every character escaped: whoever pastes a novel is told which
/// limit it breaks.
const MAX_BODY: usize = 1_000_000;
/// The same for someone who has not signed in where people do: an address, a name and a password.
const MAX_STRANGER_BODY: usize = 16_000;
/// Where reading a body stops, kept or not.
const MAX_READ: usize = 16_000_000;
/// Time to send a body. Longer than the longest context takes on a slow phone.
const BODY_TIME: Duration = Duration::from_secs(60);

/// Stands in front of every route.
pub async fn guard(State(app): State<App>, req: Request, next: Next) -> Result<Response, Failure> {
    let (mut parts, mut body) = req.into_parts();
    check(&parts.headers, parts.uri.path(), app.allow_open, &app.host_names)?;
    let mut caller = admit(&app, &parts).await?;
    if !parts.method.is_safe() {
        let is_stranger = app.has_accounts() && caller.person.is_none();
        body = whole(body, if is_stranger { MAX_STRANGER_BODY } else { MAX_BODY }).await?.into();
        // It may have taken its time on purpose: whoever lost their rights meanwhile does nothing more.
        if !is_stranger {
            caller = admit(&app, &parts).await?;
        }
    }
    parts.extensions.insert(caller);
    // A key can take 20 seconds to check: whoever cancels meanwhile must not find it saved.
    let checks_a_key = parts.uri.path().starts_with("/api/providers");
    let handled = next.run(Request::from_parts(parts, body));
    if checks_a_key {
        return Ok(handled.await);
    }
    // A client that leaves must not cut the others between two writes: the work goes on without it.
    Ok(finished(tokio::spawn(handled.instrument(tracing::Span::current()))).await)
}

/// The bytes of a body. The excess is read without being kept: hanging up in the middle would lose the answer that says why.
async fn whole(body: Body, max: usize) -> Result<Bytes> {
    let read = async {
        let (mut chunks, mut kept, mut size) = (body.into_data_stream(), Vec::new(), 0);
        while let Some(chunk) = chunks.next().await {
            let chunk = chunk.map_err(|_| Error::invalid("invalid_body").with("reason", "cut"))?;
            size += chunk.len();
            match size {
                _ if size <= max => kept.extend_from_slice(&chunk),
                _ if size <= MAX_READ => kept = Vec::new(),
                _ => break,
            }
        }
        if size > max { Err(Error::new(ErrorKind::TooLarge, "body_too_large")) } else { Ok(kept.into()) }
    };
    let late = |_| Error::invalid("invalid_body").with("reason", "too slow");
    tokio::time::timeout(BODY_TIME, read).await.map_err(late)?
}

/// What a route asks of its caller, where people sign in.
#[derive(Debug, PartialEq)]
enum Needs {
    Nothing,
    Session,
    Admin,
}

/// A route that nobody listed here is for admins: one added later is closed until someone decides otherwise. `None` is for
/// what is no route: a file of the web app, which holds nothing, or a wrong address of the API.
fn needs(method: &Method, path: &str, route: Option<&str>) -> Needs {
    let Some(route) = route else {
        return if path.starts_with("/api") { Needs::Session } else { Needs::Nothing };
    };
    match route.strip_prefix("/api").unwrap_or_default() {
        "/me" if method.is_safe() => Needs::Nothing,
        "/sign-in" | "/sign-out" | "/links/{token}" => Needs::Nothing,
        "/me" | "/me/key" | "/settings" | "/stream" | MCP => Needs::Session,
        "/people" | "/agents" | "/providers" if method.is_safe() => Needs::Session,
        "/questions" | "/questions/{id}" | "/questions/{id}/restore" | "/questions/{id}/debates" => Needs::Session,
        "/questions/{id}/decision" | "/questions/{id}/export" | "/debates/{id}/stop" => Needs::Session,
        _ => Needs::Admin,
    }
}

const MCP: &str = "/mcp";

/// Whether a route is only about people who sign in.
fn is_about_people(method: &Method, route: &str) -> bool {
    let route = route.strip_prefix("/api").unwrap_or_default();
    route == "/me" && !method.is_safe()
        || matches!(route, "/me/key" | "/sign-in" | "/sign-out" | "/links/{token}")
        || route.starts_with("/people")
}

/// Finds who calls, and refuses whoever may not. The only place that does, but for the number of rounds.
async fn admit(app: &App, parts: &Parts) -> Result<Caller> {
    let (method, route) = (&parts.method, parts.extensions.get::<MatchedPath>().map(MatchedPath::as_str));
    if !app.has_accounts() {
        let off = route.is_some_and(|route| is_about_people(method, route));
        return if off { Err(Error::conflict("accounts_off")) } else { Ok(Caller::default()) };
    }
    let needs = needs(method, parts.uri.path(), route);
    if needs == Needs::Nothing && route.is_none() {
        return Ok(Caller::default());
    }
    let is_mcp = route.is_some_and(|route| route.ends_with(MCP));
    let mut caller = Caller::find(app, &parts.headers, is_mcp).await?;
    caller.as_admin = needs == Needs::Admin;
    match (&caller.person, needs) {
        (None, Needs::Session | Needs::Admin) => {
            let code = if is_mcp { "key_refused" } else { "signed_out" };
            Err(Error::new(ErrorKind::Unauthorized, code))
        }
        (Some(person), Needs::Admin) if !person.admin => Err(Error::forbidden("admins_only")),
        _ => Ok(caller),
    }
}

fn check(headers: &HeaderMap, path: &str, allow_open: bool, names: &[String]) -> Result<()> {
    let hosts: Vec<_> = headers.get_all(HOST).iter().chain(headers.get_all(FORWARDED_HOST)).collect();
    let hosts: Vec<_> = hosts.into_iter().map(|host| host.to_str().unwrap_or_default()).collect();
    // With a public name, the API keeps to it. A tool that runs here could be talked into reading `localhost` by a page.
    let named = !names.is_empty() && !allow_open && path.starts_with("/api");
    let known = |host: &&str| is_ours(host, names) || !named && is_here(host, allow_open);
    if hosts.is_empty() || !hosts.iter().all(known) {
        return Err(Error::forbidden("unknown_host"));
    }
    // A tunnel or a proxy put in front of a server started for this machine alone.
    let here = |ip: &str| ip.trim().parse().is_ok_and(|ip: IpAddr| ip.to_canonical().is_loopback());
    let mut callers = headers.get_all(FORWARDED_FOR).iter();
    let open = allow_open || !names.is_empty();
    if !open && !callers.all(|list| list.to_str().is_ok_and(|list| list.split(',').all(here))) {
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

/// Whether this is a name that the person gave. The server answers to no other: any site could point its own name at
/// 127.0.0.1, and read everything from the browser of whoever visits it.
fn is_ours(host: &str, names: &[String]) -> bool {
    host.parse::<Authority>().is_ok_and(|host| names.iter().any(|ours| host.host().eq_ignore_ascii_case(ours)))
}

/// Whether this names the machine itself. No site can take an IP address for its name.
pub fn is_here(host: &str, allow_open: bool) -> bool {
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

/// What a task gives, when nobody aborts it. Dropping this future leaves the task running.
pub async fn finished<T>(task: JoinHandle<T>) -> T {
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
    use futures_util::stream;

    use super::*;

    #[tokio::test(start_paused = true)]
    async fn a_body_that_never_ends_or_is_too_long_is_given_up() {
        let first = stream::iter([Ok::<_, std::io::Error>("{")]);
        let endless = Body::from_stream(first.chain(stream::pending()));
        let gave_up = tokio::time::timeout(2 * BODY_TIME, whole(endless, 10)).await.expect("an end").unwrap_err();
        assert_eq!((gave_up.kind, gave_up.note.params["reason"].as_str()), (ErrorKind::Invalid, "too slow"));
        assert_eq!(whole(Body::from("12345"), 4).await.unwrap_err().kind, ErrorKind::TooLarge);
        let flood = Body::from_stream(stream::repeat_with(|| Ok::<_, std::io::Error>(vec![b' '; 100_000])));
        assert_eq!(whole(flood, 4).await.unwrap_err().kind, ErrorKind::TooLarge, "it does not wait for the end");
        assert_eq!(whole(Body::from("12345"), 5).await.unwrap(), "12345");
    }

    type Headers<const N: usize> = [(&'static str, &'static str); N];

    /// The code of the refusal, or "" when it goes through.
    fn verdict<const N: usize>(allow_open: bool, path: &str, list: Headers<N>) -> String {
        code(allow_open, &[], path, list)
    }

    /// The same behind a proxy, for a server that has a public name.
    fn named<const N: usize>(path: &str, list: Headers<N>) -> String {
        code(false, &["agora.example.com".to_owned()], path, list)
    }

    fn code<const N: usize>(allow_open: bool, names: &[String], path: &str, list: Headers<N>) -> String {
        let headers =
            list.into_iter().map(|(k, v)| (HeaderName::from_static(k), HeaderValue::from_static(v))).collect();
        check(&headers, path, allow_open, names).err().map(|e| e.note.code).unwrap_or_default()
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
    fn a_public_name_opens_to_that_name_and_nothing_else() {
        for host in ["agora.example.com", "AGORA.example.com", "agora.example.com:443", "localhost:3400"] {
            assert_eq!(named("/", [("host", host), ("x-forwarded-for", "203.0.113.9")]), "", "{host}");
        }
        for host in [
            "example.com",
            "evil.agora.example.com",
            "agora.example.com.evil.test",
            "evil-agora.example.com",
            "agora.example.com@evil.test",
            "agora.example.com, evil.test",
            "agora.example.com.",
            "https://agora.example.com",
            "192.168.1.7:3400",
        ] {
            assert_eq!(named("/", [("host", host)]), "unknown_host", "{host}");
            let through = [("host", "agora.example.com"), ("x-forwarded-host", host)];
            assert_eq!(named("/", through), "unknown_host", "{host}");
            // A page can set this header on requests to its own site, whose name then leads here.
            assert_eq!(
                named("/", [("host", host), ("x-forwarded-host", "agora.example.com")]),
                "unknown_host",
                "{host}"
            );
        }
        // A tool in its sandbox shares the network of this machine. Health checks only need the page, which holds nothing.
        for host in ["localhost:3400", "127.0.0.1:3400", "[::1]:3400"] {
            assert_eq!(named("/api/questions", [("host", host)]), "unknown_host", "{host}");
            let through = [("host", host), ("x-forwarded-host", "agora.example.com")];
            assert_eq!(named("/api/questions", through), "unknown_host", "{host}");
        }
        // The page is served over https, and the proxy speaks http to this server.
        let page = |origin, site| {
            named("/api/questions", [("host", "agora.example.com"), ("origin", origin), ("sec-fetch-site", site)])
        };
        assert_eq!(page("https://agora.example.com", "same-origin"), "");
        for origin in ["https://example.com", "https://agora.example.com:8443", "https://localhost", "null"] {
            assert_eq!(page(origin, "same-origin"), "bad_origin", "{origin}");
        }
        // Whoever holds the network can forge the page of this very name without https: browsers call it another site.
        assert_eq!(page("http://agora.example.com", "cross-site"), "bad_origin");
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
