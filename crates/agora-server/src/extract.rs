//! What handlers ask for: a JSON body, a signed-in user, an admin, and how the caller reached us.

use std::net::{IpAddr, Ipv6Addr, SocketAddr};
use std::time::Duration;

use agora_store::{Error, ErrorKind, Result, now};
use agora_types::{Role, SignInMode, User};
use axum::extract::{ConnectInfo, FromRequest, FromRequestParts, Request};
use axum::http::header::{HOST, ORIGIN};
use axum::http::request::Parts;
use axum::http::{Extensions, HeaderMap, Uri};
use axum_extra::extract::CookieJar;
use axum_extra::extract::cookie::{Cookie, SameSite};
use futures_util::StreamExt;
use serde::de::DeserializeOwned;

use crate::app::{App, Options};
use crate::error::Failure;
use crate::password::{digest, secret};

/// Largest body accepted. The longest page is 2 MB; the rest is room for JSON escapes.
const MAX_BODY: usize = 4_000_000;

/// Time to send a body. Longer than a full page takes on a slow phone, but a silent client does not hold on for ever.
const BODY_TIME: Duration = Duration::from_secs(60);

const SESSION_COOKIE: &str = "agora_session";
/// The addresses a request went through. Each proxy adds the one it was called from at the end.
const FORWARDED_FOR: &str = "x-forwarded-for";

const SESSION: time::Duration = time::Duration::days(30);

/// JSON body, read with a size limit. Fails with `invalid_body` or `body_too_large`.
pub struct Body<T>(pub T);

/// The person behind the request. In an instance without sign-in, its owner.
pub struct Me(pub User);

pub struct Admin(pub User);

impl<T: DeserializeOwned> FromRequest<App> for Body<T> {
    type Rejection = Failure;

    async fn from_request(req: Request, _app: &App) -> Result<Self, Failure> {
        let parsed = serde_json::from_slice(&read_body(req, MAX_BODY, "body_too_large").await?);
        Ok(Self(parsed.map_err(|e| Error::invalid("invalid_body").with("reason", e))?))
    }
}

/// The bytes of a body. Fails with `invalid_body`, or with `code` beyond `max` bytes.
pub async fn read_body(req: Request, max: usize, code: &str) -> Result<Vec<u8>> {
    let mut chunks = req.into_body().into_data_stream();
    let mut body = Vec::new();
    let mut size = 0;
    let read = async {
        // The excess is read without being kept: hanging up in the middle would lose the answer.
        while let Some(chunk) = chunks.next().await {
            let chunk = chunk.map_err(|_| Error::invalid("invalid_body"))?;
            size += chunk.len();
            if size <= max {
                body.extend_from_slice(&chunk);
            }
        }
        Ok::<_, Error>(())
    };
    let late = |_| Error::invalid("invalid_body").with("reason", "too slow");
    tokio::time::timeout(BODY_TIME, read).await.map_err(late)??;
    if size > max { Err(Error::new(ErrorKind::TooLarge, code)) } else { Ok(body) }
}

impl FromRequestParts<App> for Me {
    type Rejection = Failure;

    async fn from_request_parts(parts: &mut Parts, app: &App) -> Result<Self, Failure> {
        Ok(Self(signed_in(app, &parts.headers).await?))
    }
}

impl FromRequestParts<App> for Admin {
    type Rejection = Failure;

    async fn from_request_parts(parts: &mut Parts, app: &App) -> Result<Self, Failure> {
        let user = signed_in(app, &parts.headers).await?;
        if user.role != Role::Admin {
            return Err(Error::forbidden("admins_only").into());
        }
        Ok(Self(user))
    }
}

/// Who these headers belong to. Ask again to know whether a long request is still allowed.
pub async fn signed_in(app: &App, headers: &HeaderMap) -> Result<User> {
    let user = match app.store.config().await?.mode {
        SignInMode::None if !may_be_open(headers, &app.options) => return Err(Error::forbidden("open_refused")),
        SignInMode::None => app.store.owner().await?,
        SignInMode::Email => match session(&CookieJar::from_headers(headers)) {
            Some(token_hash) => app.store.session_user(&token_hash).await?,
            None => None,
        },
    };
    user.ok_or_else(|| Error::new(ErrorKind::Unauthorized, "signed_out"))
}

/// Whether an instance without sign-in may answer this request. A proxy or a tunnel put in front of a server that was
/// started for this machine alone shows in the addresses it adds.
fn may_be_open(headers: &HeaderMap, options: &Options) -> bool {
    let here = |ip: &str| ip.trim().parse().is_ok_and(|ip: IpAddr| ip.to_canonical().is_loopback());
    let mut callers = headers.get_all(FORWARDED_FOR).iter();
    options.allow_open || !options.exposed && callers.all(|v| v.to_str().is_ok_and(|list| list.split(',').all(here)))
}

/// Digest of the session token in the cookies.
fn session(jar: &CookieJar) -> Option<String> {
    jar.get(SESSION_COOKIE).map(|cookie| digest(cookie.value()))
}

/// How the caller reached us, and the session it holds.
pub struct Visit {
    /// Address of the caller, as far as we can trust it. Only used to count tries.
    pub ip: String,
    /// What the browser shows before the path: `https://agora.example.com`.
    pub origin: String,
    /// An instance without sign-in would answer this caller.
    pub may_be_open: bool,
    jar: CookieJar,
}

impl FromRequestParts<App> for Visit {
    type Rejection = std::convert::Infallible;

    async fn from_request_parts(parts: &mut Parts, app: &App) -> Result<Self, Self::Rejection> {
        let (headers, options) = (&parts.headers, &app.options);
        Ok(Self {
            ip: caller_ip(headers, &parts.extensions, options),
            origin: origin(headers, options),
            may_be_open: may_be_open(headers, options),
            jar: CookieJar::from_headers(headers),
        })
    }
}

impl Visit {
    pub fn session(&self) -> Option<String> {
        session(&self.jar)
    }

    /// Signs `user_id` in. The session this browser held until now dies with its cookie.
    pub async fn sign_in(self, app: &App, user_id: &str) -> Result<CookieJar> {
        if let Some(previous) = self.session() {
            app.store.delete_session(&previous).await?;
        }
        let token = secret();
        let expires_at = now() + i64::try_from(SESSION.whole_milliseconds()).unwrap_or(i64::MAX);
        app.store.create_session(user_id, &digest(&token), expires_at).await?;
        let cookie = Cookie::build((SESSION_COOKIE, token))
            .path("/")
            .http_only(true)
            .same_site(SameSite::Lax)
            .secure(self.origin.starts_with("https://"))
            .max_age(SESSION);
        Ok(self.jar.add(cookie))
    }

    pub async fn sign_out(self, app: &App) -> Result<CookieJar> {
        if let Some(token_hash) = self.session() {
            app.store.delete_session(&token_hash).await?;
        }
        Ok(self.jar.remove(Cookie::build(SESSION_COOKIE).path("/")))
    }
}

/// Behind a reverse proxy, the address it says. Anyone can write that header, so it only counts when it comes from
/// this machine or, once a public URL says that a proxy exists, from the private network.
///
/// The smallest network a provider gives over IPv6 is a /64: whoever holds one has all its addresses, and counts once.
fn caller_ip(headers: &HeaderMap, extensions: &Extensions, options: &Options) -> String {
    let Some(ConnectInfo(peer)) = extensions.get::<ConnectInfo<SocketAddr>>() else {
        return "unknown".to_owned();
    };
    let peer = peer.ip().to_canonical();
    let proxy = match peer {
        IpAddr::V4(ip) => ip.is_loopback() || options.public_url.is_some() && ip.is_private(),
        IpAddr::V6(ip) => ip.is_loopback() || options.public_url.is_some() && ip.is_unique_local(),
    };
    let forwarded = headers.get_all(FORWARDED_FOR).iter().next_back().and_then(|list| list.to_str().ok());
    let forwarded = forwarded.and_then(|list| list.rsplit(',').next()?.trim().parse::<IpAddr>().ok());
    match forwarded.filter(|_| proxy).map_or(peer, |ip| ip.to_canonical()) {
        IpAddr::V4(ip) => ip.to_string(),
        IpAddr::V6(ip) => Ipv6Addr::from_bits(ip.to_bits() >> 64 << 64).to_string(),
    }
}

fn origin(headers: &HeaderMap, options: &Options) -> String {
    let host = requested_host(headers).unwrap_or("localhost");
    let public = options.public_url.as_deref().filter(|url| authority(url).is_some_and(|a| same(&a, host)));
    if let Some(url) = public {
        return url.trim_end_matches('/').to_owned();
    }
    let https = text(headers, "x-forwarded-proto") == Some("https");
    format!("{}://{host}", if https { "https" } else { "http" })
}

/// Whether the server answers to the name the caller used. Without this, any site could point its own name at
/// 127.0.0.1 and talk to an instance from the browser of its owner.
pub fn known_host(headers: &HeaderMap, options: &Options) -> bool {
    let Some(host) = text(headers, HOST.as_str()).and_then(host_name) else { return false };
    let public = options.public_url.as_deref().and_then(authority);
    let allowed = options.allowed_hosts.iter().chain(&public).filter_map(|allowed| host_name(allowed));
    ["localhost".to_owned(), "127.0.0.1".to_owned(), "[::1]".to_owned()].into_iter().chain(allowed).any(|h| h == host)
}

/// Whether a write comes from our own pages, or from a program: only browsers send `Origin`, and always do.
pub fn same_origin(headers: &HeaderMap, options: &Options) -> bool {
    let Some(origin) = headers.get(ORIGIN) else { return true };
    // A sandboxed frame sends `null`, which is not an address.
    let Some(origin) = origin.to_str().ok().and_then(authority) else { return false };
    let ours = requested_host(headers).is_some_and(|host| same(&origin, host));
    ours || options.public_url.as_deref().and_then(authority).is_some_and(|public| same(&origin, &public))
}

/// The host in the address bar. A page of another site cannot set `X-Forwarded-Host` without our consent.
fn requested_host(headers: &HeaderMap) -> Option<&str> {
    text(headers, "x-forwarded-host").or_else(|| text(headers, HOST.as_str()))
}

fn text<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers.get(name)?.to_str().ok()
}

fn same(a: &str, b: &str) -> bool {
    a.eq_ignore_ascii_case(b)
}

/// `host:port` of an absolute URL.
fn authority(url: &str) -> Option<String> {
    let url: Uri = url.parse().ok()?;
    url.scheme()?;
    url.authority().map(ToString::to_string)
}

/// `Agora.Example:3400` → `agora.example`. IPv6 addresses keep their brackets.
fn host_name(host: &str) -> Option<String> {
    let authority: axum::http::uri::Authority = host.parse().ok()?;
    Some(authority.host().to_ascii_lowercase())
}

#[cfg(test)]
mod tests {
    use axum::http::{HeaderName, HeaderValue};

    use super::*;

    fn headers<const N: usize>(list: [(&'static str, &'static str); N]) -> HeaderMap {
        list.into_iter().map(|(k, v)| (HeaderName::from_static(k), HeaderValue::from_static(v))).collect()
    }

    fn public() -> Options {
        Options {
            public_url: Some("https://agora.example".into()),
            allowed_hosts: vec!["box.lan".into()],
            ..Options::default()
        }
    }

    #[test]
    fn only_answers_to_its_own_names() {
        for host in ["localhost:3400", "127.0.0.1", "[::1]:3400", "agora.example", "Agora.Example:443", "box.lan:3400"]
        {
            assert!(known_host(&headers([("host", host)]), &public()), "{host}");
        }
        for host in ["evil.example", "localhost.evil.example", "agora.example.evil", "192.168.1.7", "", "a b"] {
            assert!(!known_host(&headers([("host", host)]), &public()), "{host}");
        }
        assert!(!known_host(&headers([]), &public()));
        assert!(!known_host(&headers([("host", "agora.example")]), &Options::default()));
    }

    #[test]
    fn writes_only_come_from_its_own_pages() {
        let from = |origin, host| same_origin(&headers([("origin", origin), ("host", host)]), &public());
        assert!(from("http://localhost:3400", "localhost:3400"));
        assert!(from("https://agora.example", "10.0.0.5:3400"), "a proxy may rewrite the host");
        assert!(!from("http://localhost:8080", "localhost:3400"), "another program on this machine");
        assert!(!from("https://evil.example", "localhost:3400"));
        assert!(!from("null", "localhost:3400"));
        assert!(same_origin(&headers([("host", "localhost:3400")]), &public()), "a program sends no origin");
        let dev =
            [("origin", "http://localhost:3000"), ("host", "localhost:3400"), ("x-forwarded-host", "localhost:3000")];
        assert!(same_origin(&headers(dev), &public()));
    }

    #[test]
    fn links_and_cookies_follow_the_address_in_use() {
        assert_eq!(origin(&headers([("host", "agora.example")]), &public()), "https://agora.example");
        assert_eq!(origin(&headers([("host", "localhost:3400")]), &public()), "http://localhost:3400");
        let proxied = headers([("host", "box.lan"), ("x-forwarded-proto", "https")]);
        assert_eq!(origin(&proxied, &public()), "https://box.lan");
    }

    #[test]
    fn a_caller_from_elsewhere_shows_in_what_the_proxy_adds() {
        let open = |list, options: &Options| may_be_open(&headers([("x-forwarded-for", list)]), options);
        for list in ["127.0.0.1", "::1", "::ffff:127.0.0.1, 127.0.0.1"] {
            assert!(open(list, &Options::default()), "{list}");
        }
        for list in ["203.0.113.9", "203.0.113.9, 127.0.0.1", "192.168.1.7", "unknown", ""] {
            assert!(!open(list, &Options::default()), "{list}");
            assert!(open(list, &Options { allow_open: true, ..Options::default() }), "{list}");
        }
        assert!(may_be_open(&headers([]), &Options::default()));
        assert!(!may_be_open(&headers([]), &Options { exposed: true, ..Options::default() }));
    }

    #[tokio::test(start_paused = true)]
    async fn a_body_that_never_ends_is_given_up() {
        let store = agora_store::Store::memory().unwrap();
        let secrets = agora_agents::Secrets::ephemeral();
        let engine = agora_agents::Engine::new(store.clone(), secrets.clone());
        let app = App { store, engine, secrets, options: Default::default() };
        let first = futures_util::stream::iter([Ok::<_, std::io::Error>("{")]);
        let body = axum::body::Body::from_stream(first.chain(futures_util::stream::pending()));
        let read = Body::<serde_json::Value>::from_request(Request::new(body), &app);
        let gave_up = tokio::time::timeout(2 * BODY_TIME, read).await.expect("an end");
        assert_eq!(gave_up.err().expect("refused").0.note.code, "invalid_body");
    }

    #[test]
    fn one_ipv6_network_counts_as_one_caller() {
        let ip = |forwarded: &'static str| {
            let mut extensions = Extensions::new();
            extensions.insert(ConnectInfo(SocketAddr::from(([127, 0, 0, 1], 5000))));
            caller_ip(&headers([("x-forwarded-for", forwarded)]), &extensions, &Options::default())
        };
        assert_eq!(ip("2001:db8:1:2::7"), ip("2001:db8:1:2:aaaa:bbbb:cccc:dddd"));
        assert_ne!(ip("2001:db8:1:2::7"), ip("2001:db8:1:3::7"));
        assert_eq!(ip("::ffff:9.9.9.9"), "9.9.9.9");
    }

    #[test]
    fn a_stranger_cannot_choose_the_address_it_is_counted_under() {
        let ip = |peer: &str, options: &Options| {
            let mut extensions = Extensions::new();
            extensions.insert(ConnectInfo(SocketAddr::new(peer.parse().unwrap(), 5000)));
            caller_ip(&headers([("x-forwarded-for", "1.1.1.1, 9.9.9.9")]), &extensions, options)
        };
        assert_eq!(ip("127.0.0.1", &Options::default()), "9.9.9.9");
        assert_eq!(ip("172.17.0.2", &public()), "9.9.9.9");
        assert_eq!(ip("172.17.0.2", &Options::default()), "172.17.0.2");
        assert_eq!(ip("8.8.8.8", &public()), "8.8.8.8");
        assert_eq!(ip("::ffff:8.8.8.8", &public()), "8.8.8.8");
    }
}
