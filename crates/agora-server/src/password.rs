//! Passwords, and the random secrets behind sessions, links and API keys.

use std::panic::resume_unwind;

use agora_store::{Error, ErrorKind, Result};
use agora_types::MIN_PASSWORD;
use argon2::Argon2;
use argon2::password_hash::phc::PasswordHash;
use argon2::password_hash::{PasswordHasher, PasswordVerifier};
use rand::RngExt;
use rand::distr::Alphanumeric;
use sha2::{Digest, Sha256};
use tokio::sync::Semaphore;

const MAX_PASSWORD: usize = 200;

/// Matches no password, and costs as much to check as a real hash: the time of an answer must not tell which
/// addresses have an account.
const NOBODY: &str =
    "$argon2id$v=19$m=19456,t=2,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

/// Each computation takes 19 MB: a burst of sign-ins waits here instead of filling the memory.
static HASHING: Semaphore = Semaphore::const_new(4);

/// 256 random bits, safe in a URL and in a cookie.
pub fn secret() -> String {
    rand::rng().sample_iter(Alphanumeric).take(43).map(char::from).collect()
}

/// What the database keeps of a secret. Comparing two digests tells nothing about the secrets through timing.
pub fn digest(secret: &str) -> String {
    Sha256::digest(secret).iter().map(|byte| format!("{byte:02x}")).collect()
}

/// Refuses a password too short to protect an account.
pub async fn hash(password: String) -> Result<String> {
    let length = password.chars().count();
    if length < MIN_PASSWORD {
        return Err(Error::invalid("password_too_short").with("min", MIN_PASSWORD));
    }
    if length > MAX_PASSWORD {
        return Err(Error::invalid("password_too_long").with("max", MAX_PASSWORD));
    }
    let hashed = blocking(move || Argon2::default().hash_password(password.as_bytes()).map(|h| h.to_string())).await;
    hashed.map_err(|e| Error::new(ErrorKind::Internal, "internal").with("cause", e))
}

/// `stored` is `None` when there is no account, or no password on it.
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
    let _permit = HASHING.acquire().await;
    tokio::task::spawn_blocking(work).await.unwrap_or_else(|e| resume_unwind(e.into_panic()))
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
