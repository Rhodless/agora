//! Passwords, and the random secrets behind sessions, links and keys.

use agora_store::{Error, LinkTo, Result, Store, now};
use agora_types::{MIN_PASSWORD, Millis, NewLink};
use argon2::Argon2;
use argon2::password_hash::phc::PasswordHash;
use argon2::password_hash::{PasswordHasher, PasswordVerifier};
use rand::RngExt;
use rand::distr::Alphanumeric;
use sha2::{Digest, Sha256};
use tokio::sync::Semaphore;

use crate::guard::finished;

const MAX_PASSWORD: u32 = 200;
const DAY: Millis = 24 * 3_600_000;

/// Matches no password, and costs as much to check as a real hash: the time of an answer must not tell which
/// addresses have an account.
const NOBODY: &str =
    "$argon2id$v=19$m=19456,t=2,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

/// Each computation takes 19 MB: a burst of sign-ins waits here instead of filling the memory.
static HASHING: Semaphore = Semaphore::const_new(4);

/// A link for someone to open. Only its digest is kept: this is the only time it can be read.
pub async fn create_link(store: &Store, to: LinkTo) -> Result<NewLink> {
    let expires_at =
        now() + if matches!(to, LinkTo::Password(_) | LinkTo::PasswordFromTerminal(_)) { DAY } else { 7 * DAY };
    let token = secret();
    store.create_link(to, &digest(&token), expires_at).await?;
    Ok(NewLink { path: format!("/join/{token}"), expires_at })
}

/// 256 random bits, safe in a URL and in a cookie.
pub fn secret() -> String {
    rand::rng().sample_iter(Alphanumeric).take(43).map(char::from).collect()
}

/// What the database keeps of a secret. Comparing two digests tells nothing about the secrets through timing.
pub fn digest(secret: impl AsRef<[u8]>) -> String {
    Sha256::digest(secret).iter().map(|byte| format!("{byte:02x}")).collect()
}

/// What a browser keeps once it has signed in with a password: it proves that, and nothing else. Only this server can make
/// it, from a hash whose salt never leaves the database, and a new password makes it worthless.
pub fn mark(stored: &str) -> String {
    digest(format!("known {stored}"))
}

/// Refuses a password too short to protect an account.
pub async fn hash(password: String) -> Result<String> {
    let length = password.chars().count();
    if length < MIN_PASSWORD as usize {
        return Err(Error::invalid("password_too_short").with("min", MIN_PASSWORD));
    }
    if length > MAX_PASSWORD as usize {
        return Err(Error::invalid("password_too_long").with("max", MAX_PASSWORD));
    }
    let hashed = blocking(move || Argon2::default().hash_password(password.as_bytes()).map(|h| h.to_string())).await;
    hashed.map_err(Error::internal)
}

/// `stored` is `None` when there is no account.
pub async fn verify(password: String, stored: Option<String>) -> bool {
    blocking(move || {
        let known = stored.is_some();
        let stored = stored.as_deref().unwrap_or(NOBODY);
        let matches = PasswordHash::new(stored)
            .is_ok_and(|hash| Argon2::default().verify_password(password.as_bytes(), &hash).is_ok());
        matches && known
    })
    .await
}

async fn blocking<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> T {
    // Only fails once closed, and nothing closes it.
    let permit = HASHING.acquire().await;
    let work = move || {
        let _permit = permit; // Held by the computation, not by the caller, who may leave first.
        work()
    };
    finished(tokio::task::spawn_blocking(work)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_password_only_matches_its_own_hash() {
        let first = hash("correct horse".into()).await.unwrap();
        let second = hash("correct horse".into()).await.unwrap();
        assert_ne!(first, second, "each hash has its own salt");
        assert!(verify("correct horse".into(), Some(first.clone())).await);
        assert!(!verify("Correct horse".into(), Some(first)).await);
        assert!(!verify("correct horse".into(), None).await);
        assert!(!verify(String::new(), Some("not a hash".into())).await);
        assert!(hash("too short".into()).await.is_err());
    }

    #[tokio::test]
    async fn a_caller_who_leaves_does_not_make_room_for_another() {
        let (begin, begun) = std::sync::mpsc::channel();
        let (end, ended) = std::sync::mpsc::channel::<()>();
        let mut call = Box::pin(blocking(move || {
            begin.send(()).unwrap();
            ended.recv()
        }));
        // Its own word for it: a permit that is taken may be that of another test.
        while begun.try_recv().is_err() {
            assert!(futures_util::poll!(&mut call).is_pending());
            tokio::task::yield_now().await;
        }
        drop(call);
        // Other tests hash too: they give their permits back, this one is kept.
        for _ in 0..100 {
            assert!(HASHING.available_permits() < 4);
            tokio::time::sleep(std::time::Duration::from_millis(1)).await;
        }
        end.send(()).unwrap();
    }

    #[test]
    fn a_missing_account_costs_as_much_as_a_real_one() {
        let real = Argon2::default().hash_password(b"x").unwrap().to_string();
        let cost = |hash: &str| hash.split('$').take(4).map(str::to_owned).collect::<Vec<_>>();
        assert_eq!(cost(NOBODY), cost(&real));
        assert!(PasswordHash::new(NOBODY).is_ok());
    }

    #[test]
    fn secrets_are_long_and_never_stored_in_clear() {
        let (a, b) = (secret(), secret());
        assert_ne!(a, b);
        assert_eq!(a.len(), 43);
        assert_eq!(digest("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }
}
