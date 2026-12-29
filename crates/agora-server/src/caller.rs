//! Who calls: the person behind a session or a key, and the address they call from.

use std::convert::Infallible;
use std::net::{IpAddr, Ipv6Addr, SocketAddr};

use agora_store::{Pass, Result, Store, now};
use agora_types::{Millis, Person};
use axum::extract::{ConnectInfo, FromRequestParts};
use axum::http::header::{COOKIE, SET_COOKIE};
use axum::http::request::Parts;
use axum::http::{Extensions, HeaderMap, HeaderName};
use axum::response::AppendHeaders;

use crate::App;
use crate::password::{digest, mark, secret};

const SESSION_COOKIE: &str = "agora_session";
/// How our cookies begin behind https. A browser takes such a name from this very host alone: a neighbour under the same
/// domain can plant none.
const SAFE: &str = "__Host-";
const SESSION_SECONDS: Millis = 30 * 24 * 3600;
/// Holds [`mark`]. It stays after signing out, and opens nothing.
const KNOWN_COOKIE: &str = "agora_known";
const KNOWN_SECONDS: Millis = 365 * 24 * 3600;
/// For the tools that call MCP. A proxy may want `Authorization` for itself.
const KEY: &str = "x-agora-key";
/// The addresses a request went through. Each proxy adds the one it was called from at the end.
pub const FORWARDED_FOR: &str = "x-forwarded-for";

type Cookie = (HeaderName, String);

/// Put in every request by `guard`. Nobody is behind it where nobody signs in, and on the few routes open to everyone.
#[derive(Clone, Default)]
pub struct Caller {
    pub person: Option<Person>,
    pass: Option<Pass>,
    /// The route is one for admins.
    pub as_admin: bool,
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
        Ok(Self { person, pass, as_admin: false })
    }

    /// The store, for what must not survive the rights of this person: a link, a key, whatever takes long to prepare. `guard`
    /// checked them before that.
    pub fn store(&self, app: &App) -> Store {
        match &self.pass {
            Some(pass) => app.store.written_by(pass.clone(), self.as_admin),
            None => app.store.clone(),
        }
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

    /// Opens a session for whoever has just given this password, or chosen it: `stored` is its hash. The session that this
    /// browser held until now dies with its cookie.
    pub async fn sign_in(
        &self,
        app: &App,
        headers: &HeaderMap,
        person: &Person,
        stored: &str,
    ) -> Result<AppendHeaders<[Cookie; 2]>> {
        let token = secret();
        app.store.open_session(&person.id, stored, &digest(&token), now() + SESSION_SECONDS * 1000).await?;
        self.close(app).await?;
        Ok(AppendHeaders([cookie(headers, SESSION_COOKIE, &token, SESSION_SECONDS), known(headers, stored)]))
    }

    pub async fn sign_out(&self, app: &App, headers: &HeaderMap) -> Result<[Cookie; 1]> {
        self.close(app).await?;
        Ok([cookie(headers, SESSION_COOKIE, "", 0)])
    }

    async fn close(&self, app: &App) -> Result<()> {
        match self.session() {
            Some(digest) => app.store.close_session(digest).await,
            None => Ok(()),
        }
    }
}

fn session(headers: &HeaderMap) -> Option<String> {
    read(headers, SESSION_COOKIE).map(digest)
}

/// Whether this browser has already signed in with the password of this hash.
pub fn is_known(headers: &HeaderMap, stored: &str) -> bool {
    read(headers, KNOWN_COOKIE).is_some_and(|value| value == mark(stored).as_bytes())
}

/// The cookie that says so.
pub fn known(headers: &HeaderMap, stored: &str) -> Cookie {
    cookie(headers, KNOWN_COOKIE, &mark(stored), KNOWN_SECONDS)
}

/// One of our cookies. With two of them, one was planted, and nothing says which. In bytes: a neighbour under the same domain
/// may add one that is no text.
fn read<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a [u8]> {
    let start = format!("{}=", full_name(headers, name));
    let cookies = headers.get_all(COOKIE).iter().flat_map(|list| list.as_bytes().split(|byte| *byte == b';'));
    let mut found = cookies.filter_map(|cookie| cookie.trim_ascii().strip_prefix(start.as_bytes()));
    found.next().filter(|_| found.next().is_none())
}

fn cookie(headers: &HeaderMap, name: &str, value: &str, seconds: Millis) -> Cookie {
    let (name, secure) = (full_name(headers, name), if is_https(headers) { "; Secure" } else { "" });
    let cookie = format!("{name}={value}; Path=/; Max-Age={seconds}; HttpOnly; SameSite=Lax{secure}");
    (SET_COOKIE, cookie)
}

fn full_name(headers: &HeaderMap, name: &str) -> String {
    format!("{}{name}", if is_https(headers) { SAFE } else { "" })
}

/// A proxy that speaks https says so. The first value is that of the one the browser speaks to: others may follow.
pub fn is_https(headers: &HeaderMap) -> bool {
    let list = headers.get("x-forwarded-proto").and_then(|list| list.to_str().ok()).unwrap_or_default();
    list.split(',').next().is_some_and(|proto| proto.trim().eq_ignore_ascii_case("https"))
}

/// Address of the caller, as far as it can be trusted. `None` when the proxy does not say it. Only used to count tries.
pub struct Address(pub Option<String>);

impl FromRequestParts<App> for Address {
    type Rejection = Infallible;

    async fn from_request_parts(parts: &mut Parts, app: &App) -> Result<Self, Infallible> {
        Ok(Self(address(&parts.headers, &parts.extensions, !app.host_names.is_empty())))
    }
}

/// Behind a proxy, the address it says. Anyone can write that header, so it only counts when it comes from this machine
/// or, once a public name says that a proxy exists, from the private network.
///
/// A proxy that says nothing, as nginx does until it is told to, hides everyone behind its own address: that is nobody's.
///
/// Over IPv6, a home is given up to a /56, which is 256 networks and all their addresses: it counts once.
fn address(headers: &HeaderMap, extensions: &Extensions, behind_proxy: bool) -> Option<String> {
    let ConnectInfo(peer) = extensions.get::<ConnectInfo<SocketAddr>>()?;
    let peer = peer.ip().to_canonical();
    let is_proxy = match peer {
        IpAddr::V4(ip) => ip.is_loopback() || behind_proxy && ip.is_private(),
        IpAddr::V6(ip) => ip.is_loopback() || behind_proxy && ip.is_unique_local(),
    };
    let forwarded = headers.get_all(FORWARDED_FOR).iter().next_back().and_then(|list| list.to_str().ok());
    let forwarded = forwarded.and_then(|list| list.rsplit(',').next()?.trim().parse::<IpAddr>().ok());
    let caller = match forwarded {
        Some(ip) if is_proxy => ip.to_canonical(),
        None if is_proxy && behind_proxy => return None,
        _ => peer,
    };
    Some(match caller {
        IpAddr::V4(ip) => ip.to_string(),
        IpAddr::V6(ip) => Ipv6Addr::from_bits(ip.to_bits() >> 72 << 72).to_string(),
    })
}

#[cfg(test)]
mod tests {
    use axum::http::HeaderValue;

    use super::*;

    fn counted(peer: &str, forwarded: &'static str, behind_proxy: bool) -> String {
        address_of(peer, Some(forwarded), behind_proxy).expect("an address")
    }

    fn address_of(peer: &str, forwarded: Option<&'static str>, behind_proxy: bool) -> Option<String> {
        let mut extensions = Extensions::new();
        extensions.insert(ConnectInfo(SocketAddr::new(peer.parse().unwrap(), 5000)));
        let header = |list| (HeaderName::from_static(FORWARDED_FOR), HeaderValue::from_static(list));
        address(&forwarded.map(header).into_iter().collect(), &extensions, behind_proxy)
    }

    #[test]
    fn a_proxy_that_does_not_say_who_calls_is_not_taken_for_the_caller() {
        for proxy in ["127.0.0.1", "172.17.0.1", "fd00::1"] {
            for said in [None, Some("unknown"), Some("")] {
                assert_eq!(address_of(proxy, said, true), None, "{proxy} {said:?}");
            }
        }
        // Without a proxy, it is the caller. From elsewhere, whoever reaches the port has an address too.
        assert_eq!(address_of("192.168.1.8", None, false).as_deref(), Some("192.168.1.8"));
        assert_eq!(address_of("8.8.8.8", None, true).as_deref(), Some("8.8.8.8"));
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
        assert_eq!(ip("2001:db8:1:200::7"), ip("2001:db8:1:2ff:aaaa:bbbb:cccc:dddd"));
        assert_ne!(ip("2001:db8:1:200::7"), ip("2001:db8:1:300::7"));
        assert_eq!(ip("::ffff:9.9.9.9"), "9.9.9.9");
    }

    fn over(proto: &'static str, cookies: &'static str) -> HeaderMap {
        let proto = (HeaderName::from_static("x-forwarded-proto"), HeaderValue::from_static(proto));
        HeaderMap::from_iter([(COOKIE, HeaderValue::from_static(cookies)), proto])
    }

    #[test]
    fn the_session_is_found_among_other_cookies() {
        let found = |list| session(&over("http", list));
        assert_eq!(found("theme=dark; agora_session=token; a=b"), Some(digest("token")));
        assert_eq!(found("not_agora_session=token; agora_session_=token"), None);
        // Nothing says which one this browser was given here.
        assert_eq!(found("agora_session=planted; agora_session=token"), None);
    }

    #[test]
    fn an_odd_cookie_of_a_neighbour_signs_nobody_out() {
        for odd in [&b"x=\xc3\xa9; "[..], b"\xff=\xfe;", b"=; ;;x; "] {
            let list = HeaderValue::from_bytes(&[odd, b"agora_session=token"].concat()).unwrap();
            assert_eq!(session(&HeaderMap::from_iter([(COOKIE, list)])), Some(digest("token")), "{odd:?}");
        }
    }

    #[test]
    fn behind_https_a_neighbour_cannot_plant_a_session() {
        // A browser takes this name from this very host alone.
        let found = |list| session(&over("https", list));
        assert_eq!(found("agora_session=planted; __Host-agora_session=token"), Some(digest("token")));
        assert_eq!(found("agora_session=planted"), None);
    }

    #[test]
    fn a_chain_of_proxies_starts_with_the_one_the_browser_speaks_to() {
        for (proto, expected) in [("https", true), ("https, http", true), ("HTTPS,http", true), ("http, https", false)]
        {
            assert_eq!(is_https(&over(proto, "a=b")), expected, "{proto}");
        }
        let (_, cookie) = cookie(&over("https, http", "a=b"), SESSION_COOKIE, "token", 60);
        assert_eq!(cookie, "__Host-agora_session=token; Path=/; Max-Age=60; HttpOnly; SameSite=Lax; Secure");
    }
}
