//! Turns what a tool says when it fails into a sentence people can act on.

use agora_types::Note;

const LIMITED: &[&str] = &[
    "rate limit",
    "rate-limit",
    "rate_limit",
    "ratelimit",
    "usage limit",
    "limit reached",
    "limit exceeded",
    "quota",
    "too many requests",
    "resource exhausted",
    "resource_exhausted",
    "out of credits",
    "allowance",
];
const TOO_MUCH_TO_READ: &[&str] = &["context window", "context length", "context_length", "prompt is too long"];
const SIGNED_OUT: &[&str] = &[
    "not signed in",
    "not logged in",
    "sign in",
    "unauthorized",
    "unauthorised",
    "authenticat",
    "invalid api key",
    "credentials",
];
const REFUSED: &[&str] = &[
    "not exist",
    "not found",
    "not supported",
    "unsupported",
    "not available",
    "unavailable",
    "lack access",
    "invalid",
    "unknown",
];
const REFUSED_MODEL: &[&str] =
    &["unknown model", "invalid model", "unsupported model", "unrecognized model", "selected model"];
const OVERLOADED: &[&str] = &["overloaded", "capacity", "temporarily unavailable"];
const UNREACHABLE: &[&str] = &[
    "enotfound",
    "econnrefused",
    "econnreset",
    "etimedout",
    "network",
    "dns",
    "error sending request",
    "connection error",
    "connection failed",
    "connection refused",
    "disconnected",
    "timed out",
    "offline",
];

/// `raw` is what the tool printed; it goes to the server log, never to people.
pub(super) fn explain(raw: &str, model: Option<&str>) -> Note {
    let raw = raw.to_lowercase();
    let says = |list: &[&str]| list.iter().any(|sentence| raw.contains(sentence));
    let words: Vec<&str> = raw.split(|c: char| !c.is_alphanumeric()).collect();
    let word = |list: &[&str]| words.iter().any(|word| list.contains(word));

    // Not a sandbox failure of the tool: the kernel does not let bubblewrap work here.
    if raw.trim_start().starts_with("bwrap:") {
        Note::new("agent_unsandboxed")
    } else if says(LIMITED) || word(&["429"]) || near(&raw, "hit your ", &["limit"]) {
        Note::new("agent_limited")
    } else if says(TOO_MUCH_TO_READ) {
        Note::new("agent_context_full")
    } else if says(SIGNED_OUT)
        || word(&["401", "login"])
        || words.windows(2).any(|pair| pair == ["log", "in"])
        || near(&raw, "token", &["expired", "revoked", "invalid"])
        || near(&raw, "session", &["expired", "revoked", "invalid"])
    {
        Note::new("agent_signed_out")
    } else if says(OVERLOADED) || word(&["502", "503", "529"]) {
        Note::new("agent_overloaded") // Before the refusals: a model that is busy is often said to be unavailable.
    } else if says(UNREACHABLE) && !says(REFUSED_MODEL) {
        Note::new("agent_unreachable") // Before the guess below: without network, the list of models is unavailable too.
    } else if says(REFUSED_MODEL) || near(&raw, "model", REFUSED) {
        match model {
            Some(model) => Note::new("agent_model_refused").with("model", model),
            None => Note::new("agent_default_model_refused"),
        }
    } else {
        Note::new("agent_failed")
    }
}

/// One of `words` comes less than a sentence after `start`.
fn near(raw: &str, start: &str, words: &[&str]) -> bool {
    raw.match_indices(start).any(|(at, _)| {
        let after: String = raw[at + start.len()..].chars().take(80).collect();
        words.iter().any(|word| after.contains(word))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_failures_are_recognised() {
        for (raw, code) in [
            ("Error: Not signed in. To authenticate, run: codex login", "agent_signed_out"),
            ("Not logged in · Please run /login", "agent_signed_out"),
            ("missing meta credentials: run `muse login`", "agent_signed_out"),
            ("Your access token could not be refreshed because it was revoked", "agent_signed_out"),
            ("You've hit your usage limit. Try again at 3pm.", "agent_limited"),
            ("You've hit your weekly limit", "agent_limited"),
            ("HTTP 429: slow down", "agent_limited"),
            ("error sending request for url (https://example.com)", "agent_unreachable"),
            (
                "stream disconnected before completion\nfailed to refresh available models: service unavailable",
                "agent_unreachable",
            ),
            ("API Error: 529 Overloaded", "agent_overloaded"),
            ("Selected model is at capacity. Please try a different model.", "agent_overloaded"),
            ("The model is temporarily unavailable", "agent_overloaded"),
            ("bwrap: setting up uid map: Permission denied", "agent_unsandboxed"),
            ("panicked at src/main.rs:12\nstack backtrace", "agent_failed"),
            ("Please log in.", "agent_signed_out"),
            ("catalog in use, request 4290 took 401ms", "agent_failed"),
            ("", "agent_failed"),
        ] {
            assert_eq!(explain(raw, None).code, code, "{raw}");
        }
    }

    #[test]
    fn a_refused_model_is_named_when_someone_chose_it() {
        let raw = "The 'x-1' model is not supported when using this account.";
        assert_eq!(explain(raw, Some("x-1")), Note::new("agent_model_refused").with("model", "x-1"));
        assert_eq!(explain(raw, None).code, "agent_default_model_refused");
    }
}
