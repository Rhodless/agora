//! Who calls: the person behind a session or a key, and the address they call from.

use std::convert::Infallible;
use std::net::{IpAddr, Ipv6Addr, SocketAddr};

use agora_store::{Pass, Result, now};
use agora_types::{Millis, Person};
use axum::extract::{ConnectInfo, FromRequestParts};
use axum::http::header::{COOKIE, SET_COOKIE};
use axum::http::request::Parts;
use axum::http::{Extensions, HeaderMap, HeaderName};

use crate::App;
use crate::password::{digest, secret};

const SESSION_COOKIE: &str = "agora_session";
const SESSION_SECONDS: Millis = 30 * 24 * 3600;
/// For the tools that call MCP. A proxy may want `Authorization` for itself.
const KEY: &str = "x-agora-key";
/// The addresses a request went through. Each proxy adds the one it was called from at the end.
pub const FORWARDED_FOR: &str = "x-forwarded-for";

type Cookie = [(HeaderName, String); 1];

/// Put in every request by `guard`. Nobody is behind it where nobody signs in, and on the few routes open to everyone.
#[derive(Clone, Default)]
pub struct Caller {
    pub person: Option<Person>,
    pass: Option<Pass>,
}

impl Caller {
    /// `with_key`: a key opens this route too, and one that is wrong is not made up for by a session.
    pub async fn find(app: &App, headers: &HeaderMap, with_key: bool) -> Result<Self> {
        let key = headers.get(KEY).filter(|_| with_key).map(|key| Pass::Key(digest(key.as_bytes())));
        let pass = key.or_else(|| session(headers).map(Pass::Session));
        let person = match &pass {
            Some(pass) => app.store.holder(pass).await?,
            None => None,
        };
        Ok(Self { person, pass })
    }

    /// Who did it, for the store.
    pub fn id(&self) -> Option<&str> {
        self.person.as_ref().map(|person| person.id.as_str())
    }

    /// Whether this person can still come in, for an answer that takes long.
    pub async fn is_here(&self, app: &App) -> bool {
        match (&self.person, &self.pass) {
            (Some(_), Some(pass)) => app.store.holder(pass).await.is_ok_and(|person| person.is_some()),
            _ => true,
        }
    }

    /// Digest of the session this browser holds, even one that is over.
    pub fn session(&self) -> Option<&str> {
        match &self.pass {
            Some(Pass::Session(digest)) => Some(digest),
            _ => None,
        }
    }

    /// Opens a session. The one this browser held until now dies with its cookie.
    pub async fn sign_in(&self, app: &App, headers: &HeaderMap, person: &Person) -> Result<Cookie> {
        let token = secret();
        app.store.open_session(&person.id, &digest(&token), now() + SESSION_SECONDS * 1000).await?;
        self.close(app).await?;
        Ok(cookie(headers, &token, SESSION_SECONDS))
    }

    pub async fn sign_out(&self, app: &App, headers: &HeaderMap) -> Result<Cookie> {
        self.close(app).await?;
        Ok(cookie(headers, "", 0))
    }

    async fn close(&self, app: &App) -> Result<()> {
        match self.session() {
            Some(digest) => app.store.close_session(digest).await,
            None => Ok(()),
        }
    }
}

fn session(headers: &HeaderMap) -> Option<String> {
    let lists = headers.get_all(COOKIE).iter().filter_map(|list| list.to_str().ok());
    let mut cookies = lists.flat_map(|list| list.split(';')).filter_map(|cookie| cookie.trim().split_once('='));
    cookies.find(|(name, _)| *name == SESSION_COOKIE).map(|(_, token)| digest(token))
}

fn cookie(headers: &HeaderMap, token: &str, seconds: Millis) -> Cookie {
    let secure = if is_https(headers) { "; Secure" } else { "" };
    let cookie = format!("{SESSION_COOKIE}={token}; Path=/; Max-Age={seconds}; HttpOnly; SameSite=Lax{secure}");
    [(SET_COOKIE, cookie)]
}

/// A proxy that speaks https says so.
pub fn is_https(headers: &HeaderMap) -> bool {
    headers.get("x-forwarded-proto").is_some_and(|proto| proto == "https")
}

/// Address of the caller, as far as it can be trusted. Only used to count tries.
pub struct Address(pub String);

impl FromRequestParts<App> for Address {
    type Rejection = Infallible;

    async fn from_request_parts(parts: &mut Parts, app: &App) -> Result<Self, Infallible> {
        Ok(Self(address(&parts.headers, &parts.extensions, !app.host_names.is_empty())))
    }
}

/// Behind a proxy, the address it says. Anyone can write that header, so it only counts when it comes from this machine
/// or, once a public name says that a proxy exists, from the private network.
///
/// The smallest network a provider gives over IPv6 is a /64: whoever holds one has all its addresses, and counts once.
fn address(headers: &HeaderMap, extensions: &Extensions, behind_proxy: bool) -> String {
    let Some(ConnectInfo(peer)) = extensions.get::<ConnectInfo<SocketAddr>>() else {
        return "unknown".to_owned();
    };
    let peer = peer.ip().to_canonical();
    let is_proxy = match peer {
        IpAddr::V4(ip) => ip.is_loopback() || behind_proxy && ip.is_private(),
        IpAddr::V6(ip) => ip.is_loopback() || behind_proxy && ip.is_unique_local(),
    };
    let forwarded = headers.get_all(FORWARDED_FOR).iter().next_back().and_then(|list| list.to_str().ok());
    let forwarded = forwarded.and_then(|list| list.rsplit(',').next()?.trim().parse::<IpAddr>().ok());
    match forwarded.filter(|_| is_proxy).map_or(peer, |ip| ip.to_canonical()) {
        IpAddr::V4(ip) => ip.to_string(),
        IpAddr::V6(ip) => Ipv6Addr::from_bits(ip.to_bits() >> 64 << 64).to_string(),
    }
}

#[cfg(test)]
mod tests {
    use axum::http::HeaderValue;

    use super::*;

    fn counted(peer: &str, forwarded: &'static str, behind_proxy: bool) -> String {
        let mut extensions = Extensions::new();
        extensions.insert(ConnectInfo(SocketAddr::new(peer.parse().unwrap(), 5000)));
        let headers =
            HeaderMap::from_iter([(HeaderName::from_static(FORWARDED_FOR), HeaderValue::from_static(forwarded))]);
        address(&headers, &extensions, behind_proxy)
    }

    #[test]
    fn a_stranger_cannot_choose_the_address_it_is_counted_under() {
        let list = "1.1.1.1, 9.9.9.9";
        assert_eq!(counted("127.0.0.1", list, false), "9.9.9.9");
        assert_eq!(counted("172.17.0.2", list, true), "9.9.9.9");
        assert_eq!(counted("172.17.0.2", list, false), "172.17.0.2");
        assert_eq!(counted("8.8.8.8", list, true), "8.8.8.8");
        assert_eq!(counted("::ffff:8.8.8.8", list, true), "8.8.8.8");
    }

    #[test]
    fn one_ipv6_network_counts_as_one_caller() {
        let ip = |forwarded| counted("127.0.0.1", forwarded, false);
        assert_eq!(ip("2001:db8:1:2::7"), ip("2001:db8:1:2:aaaa:bbbb:cccc:dddd"));
        assert_ne!(ip("2001:db8:1:2::7"), ip("2001:db8:1:3::7"));
        assert_eq!(ip("::ffff:9.9.9.9"), "9.9.9.9");
    }

    #[test]
    fn the_session_is_found_among_other_cookies() {
        let found = |list| session(&HeaderMap::from_iter([(COOKIE, HeaderValue::from_static(list))]));
        assert_eq!(found("theme=dark; agora_session=token; a=b"), Some(digest("token")));
        assert_eq!(found("not_agora_session=token; agora_session_=token"), None);
    }
}
