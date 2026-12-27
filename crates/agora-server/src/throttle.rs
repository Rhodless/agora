//! Slows down whoever guesses passwords and codes.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use agora_store::{Error, ErrorKind, Result};

const WINDOW: Duration = Duration::from_secs(15 * 60);
/// Tries for one account. Eight is plenty for someone who hesitates between two passwords.
const PER_ACCOUNT: usize = 8;
/// Tries from one address: a whole office may share it.
const PER_IP: usize = 40;

// ponytail: counted in memory, forgotten on restart. Move it to the database if Agora ever runs as several processes.
#[derive(Clone, Default)]
pub struct Throttle(Arc<Mutex<HashMap<String, Vec<Instant>>>>);

/// A counted try. Dropping it leaves it counted.
#[must_use]
pub struct Attempt {
    throttle: Throttle,
    keys: Vec<String>,
    at: Instant,
}

impl Throttle {
    /// Counts a try before it is checked, so that simultaneous requests cannot slip under the limit.
    /// `account` says what is being guessed: an address, or the password of a signed-in person.
    pub fn attempt(&self, account: &str, ip: &str) -> Result<Attempt> {
        self.attempt_at(account, ip, Instant::now())
    }

    fn attempt_at(&self, account: &str, ip: &str, now: Instant) -> Result<Attempt> {
        let limits = [(format!("account {account}"), PER_ACCOUNT), (format!("ip {ip}"), PER_IP)];
        let mut tries = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        tries.retain(|_, times| {
            times.retain(|t| now.duration_since(*t) < WINDOW);
            !times.is_empty()
        });
        let wait = limits
            .iter()
            .filter_map(|(key, max)| {
                let times = tries.get(key)?;
                let oldest = times.len().checked_sub(*max)?;
                Some(WINDOW - now.duration_since(times[oldest]))
            })
            .max();
        if let Some(wait) = wait {
            let minutes = wait.as_secs().div_ceil(60);
            return Err(Error::new(ErrorKind::TooMany, "too_many_attempts").with("minutes", minutes));
        }
        let keys = limits.map(|(key, _)| key).to_vec();
        for key in &keys {
            tries.entry(key.clone()).or_default().push(now);
        }
        Ok(Attempt { throttle: self.clone(), keys, at: now })
    }
}

impl Attempt {
    /// It was the right person: the try no longer counts.
    pub fn forget(self) {
        let mut tries = self.throttle.0.lock().unwrap_or_else(PoisonError::into_inner);
        for key in &self.keys {
            if let Some(times) = tries.get_mut(key)
                && let Some(i) = times.iter().position(|t| *t == self.at)
            {
                times.remove(i);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wait(result: Result<Attempt>) -> Option<String> {
        result.err().map(|e| e.note.params["minutes"].clone())
    }

    #[test]
    fn eight_failures_then_a_wait_then_a_fresh_start() {
        let throttle = Throttle::default();
        let start = Instant::now();
        let minute = Duration::from_secs(60);
        for i in 0..8 {
            assert!(throttle.attempt_at("ada", &format!("10.0.0.{i}"), start).is_ok());
        }
        assert_eq!(wait(throttle.attempt_at("ada", "10.0.0.9", start)).as_deref(), Some("15"));
        assert_eq!(wait(throttle.attempt_at("ada", "10.0.0.9", start + 10 * minute)).as_deref(), Some("5"));
        assert!(throttle.attempt_at("grace", "10.0.0.9", start).is_ok(), "other accounts are not affected");
        assert!(throttle.attempt_at("ada", "10.0.0.9", start + 15 * minute).is_ok());
    }

    #[test]
    fn one_machine_cannot_try_every_account() {
        let throttle = Throttle::default();
        let now = Instant::now();
        for i in 0..40 {
            assert!(throttle.attempt_at(&format!("user{i}"), "10.0.0.1", now).is_ok());
        }
        assert!(throttle.attempt_at("ada", "10.0.0.1", now).is_err());
        assert!(throttle.attempt_at("ada", "10.0.0.2", now).is_ok());
    }

    #[test]
    fn a_right_password_does_not_count() {
        let throttle = Throttle::default();
        for _ in 0..100 {
            throttle.attempt("ada", "10.0.0.1").unwrap().forget();
        }
    }
}
