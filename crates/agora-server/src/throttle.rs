//! Slows down whoever guesses passwords and codes.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use agora_store::{Error, ErrorKind, Result};

const WINDOW: Duration = Duration::from_secs(15 * 60);
/// Tries for one account from one address. Eight is plenty for someone who hesitates between two passwords.
const PER_ACCOUNT: usize = 8;
/// Tries for one account from everywhere. Wide, or eight wrong passwords sent by anyone would keep its owner out.
const PER_PASSWORD: usize = 100;
/// Tries from one address: a whole office may share it.
const PER_IP: usize = 40;

// Counted in memory, forgotten on restart. Move it to the database if Agora ever runs as several processes.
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
    /// Counts a password before it is checked, so that simultaneous requests cannot slip under the limit.
    pub fn password(&self, account: &str, ip: &str) -> Result<Attempt> {
        self.password_at(account, ip, Instant::now())
    }

    fn password_at(&self, account: &str, ip: &str, now: Instant) -> Result<Attempt> {
        let everywhere = format!("password {account}");
        self.count([(format!("{everywhere} {ip}"), PER_ACCOUNT), (everywhere, PER_PASSWORD), per_ip(ip)], now)
    }

    /// Counts what goes through the mailbox of `email`, wherever it comes from: a code has six digits only, and dies
    /// after a few wrong tries anyway. `what` tells the emails sent from the codes tried.
    pub fn code(&self, what: &str, email: &str, ip: &str) -> Result<Attempt> {
        self.count([(format!("{what} {email}"), PER_ACCOUNT), per_ip(ip)], Instant::now())
    }

    fn count<const N: usize>(&self, limits: [(String, usize); N], now: Instant) -> Result<Attempt> {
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

fn per_ip(ip: &str) -> (String, usize) {
    (format!("ip {ip}"), PER_IP)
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
        for _ in 0..8 {
            assert!(throttle.password_at("ada", "10.0.0.9", start).is_ok());
        }
        assert_eq!(wait(throttle.password_at("ada", "10.0.0.9", start)).as_deref(), Some("15"));
        assert_eq!(wait(throttle.password_at("ada", "10.0.0.9", start + 10 * minute)).as_deref(), Some("5"));
        assert!(throttle.password_at("grace", "10.0.0.9", start).is_ok(), "other accounts are not affected");
        assert!(throttle.password_at("ada", "10.0.0.9", start + 15 * minute).is_ok());
    }

    #[test]
    fn wrong_passwords_from_elsewhere_do_not_keep_someone_out() {
        let throttle = Throttle::default();
        let now = Instant::now();
        for i in 0..99 {
            assert!(throttle.password_at("ada", &format!("10.0.0.{}", i / 8), now).is_ok());
        }
        assert!(throttle.password_at("ada", "192.0.2.7", now).is_ok());
        assert!(throttle.password_at("ada", "192.0.2.8", now).is_err(), "guessing from many addresses ends too");
    }

    #[test]
    fn a_code_is_short_so_every_address_counts() {
        let throttle = Throttle::default();
        for i in 0..8 {
            assert!(throttle.code("try", "ada", &format!("10.0.0.{i}")).is_ok());
        }
        assert!(throttle.code("try", "ada", "10.0.0.9").is_err());
        assert!(throttle.code("send", "ada", "10.0.0.9").is_ok());
        assert!(throttle.password("ada", "10.0.0.9").is_ok(), "the other way in stays open");
    }

    #[test]
    fn one_machine_cannot_try_every_account() {
        let throttle = Throttle::default();
        let now = Instant::now();
        for i in 0..40 {
            assert!(throttle.password_at(&format!("user{i}"), "10.0.0.1", now).is_ok());
        }
        assert!(throttle.password_at("ada", "10.0.0.1", now).is_err());
        assert!(throttle.password_at("ada", "10.0.0.2", now).is_ok());
    }

    #[test]
    fn a_right_password_does_not_count() {
        let throttle = Throttle::default();
        for _ in 0..100 {
            throttle.password("ada", "10.0.0.1").unwrap().forget();
        }
    }
}
