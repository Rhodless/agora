use std::{sync::LazyLock, time::Duration};

use agora_types::{Note, Vendor};
use reqwest::{
    Client, RequestBuilder, Response, Url,
    header::{HeaderName, HeaderValue},
    redirect,
};
use serde_json::Value;

use super::{Question, default_base_url, failed};
use crate::{AgentError, Target};

const MAX_ERROR: usize = 64 << 10;
const MAX_LIST: usize = 32 << 20;

static CLIENT: LazyLock<reqwest::Result<Client>> = LazyLock::new(|| {
    Client::builder()
        .user_agent(concat!("agora/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(15))
        .tcp_keepalive(Duration::from_secs(30))
        // A redirect would carry the key to an address nobody typed.
        .redirect(redirect::Policy::none())
        // Nothing outlives a call, connections included.
        .pool_max_idle_per_host(0)
        .build()
});

/// A vendor's API at one address with one key. No `Debug`: it holds the key.
pub(super) struct Endpoint {
    pub vendor: Vendor,
    client: &'static Client,
    base: Url,
    key: Option<String>,
}

impl Endpoint {
    pub fn new(vendor: Vendor, target: &Target) -> Result<Self, AgentError> {
        let client = CLIENT.as_ref().map_err(|e| {
            tracing::error!(error = %e, "no HTTP client");
            failed("agent_unreachable")
        })?;
        let address = target.base_url.as_deref().map(str::trim).filter(|url| !url.is_empty());
        let base = address.or(default_base_url(vendor)).and_then(|url| base(vendor, url));
        let key = target.key.as_deref().map(str::trim).filter(|key| !key.is_empty()).map(str::to_owned);
        if key.is_none() && vendor != Vendor::Custom {
            return Err(failed("agent_signed_out"));
        }
        Ok(Self { vendor, client, base: base.ok_or_else(|| failed("agent_bad_address"))?, key })
    }

    /// Segments are escaped: a model id cannot reach another path.
    pub fn url(&self, path: &[&str]) -> Url {
        let mut url = self.base.clone();
        if let Ok(mut segments) = url.path_segments_mut() {
            segments.pop_if_empty().extend(path);
        }
        url
    }

    /// `question` tells a refused model from a wrong address.
    pub async fn get(&self, url: Url, question: Option<&Question<'_>>) -> Result<Value, AgentError> {
        let response = self.send(self.client.get(url), question).await?;
        serde_json::from_str(&text(response, MAX_LIST).await).map_err(|_| {
            tracing::warn!(vendor = %self.vendor, "the list of models is not JSON");
            failed(self.not_this_api())
        })
    }

    /// The models listed under `field`. An answer without them comes from something else than this API.
    pub async fn list(&self, url: Url, field: &str) -> Result<Vec<Value>, AgentError> {
        match self.get(url, None).await?[field].take() {
            Value::Array(models) => Ok(models),
            _ => Err(failed(self.not_this_api())),
        }
    }

    /// Something answers, but not a list of models. Only a custom server has an address that someone can correct.
    fn not_this_api(&self) -> &'static str {
        if self.vendor == Vendor::Custom { "agent_wrong_address" } else { "agent_unreachable" }
    }

    pub async fn post(&self, url: Url, body: &Value, question: &Question<'_>) -> Result<Response, AgentError> {
        self.send(self.client.post(url).json(body), Some(question)).await
    }

    async fn send(&self, request: RequestBuilder, question: Option<&Question<'_>>) -> Result<Response, AgentError> {
        let response = self.sign(request)?.send().await.map_err(|error| {
            // The address may hold a password.
            tracing::warn!(vendor = %self.vendor, error = ?error.without_url(), "the API cannot be reached");
            unreachable(self.vendor)
        })?;
        let status = response.status();
        if status.is_success() {
            return Ok(response);
        }
        Err(self.explain(status.as_u16(), &text(response, MAX_ERROR).await, question))
    }

    fn sign(&self, request: RequestBuilder) -> Result<RequestBuilder, AgentError> {
        let request = match self.vendor {
            Vendor::Anthropic => request.header("anthropic-version", "2026-10-21"),
            _ => request,
        };
        let Some(key) = &self.key else { return Ok(request) };
        let (name, value) = match self.vendor {
            Vendor::Anthropic => (HeaderName::from_static("x-api-key"), key.clone()),
            Vendor::Google => (HeaderName::from_static("x-goog-api-key"), key.clone()),
            _ => (reqwest::header::AUTHORIZATION, format!("Bearer {key}")),
        };
        // A key with a line break in it was badly pasted.
        let mut value = HeaderValue::from_str(&value).map_err(|_| failed("agent_signed_out"))?;
        value.set_sensitive(true);
        Ok(request.header(name, value))
    }

    /// Turns a vendor's error into one people can act on. The vendor's own words only go to the log.
    pub fn explain(&self, status: u16, detail: &str, question: Option<&Question<'_>>) -> AgentError {
        let detail = self.redact(detail);
        let short: String = detail.chars().take(500).collect();
        tracing::warn!(vendor = %self.vendor, status, detail = short, "refused by the API");
        let note = note(status, &detail.to_lowercase(), question);
        if note.code == "agent_unreachable" { failed(self.not_this_api()) } else { AgentError::Failed(note) }
    }

    /// Some servers repeat the key they refuse.
    fn redact(&self, detail: &str) -> String {
        self.key.as_deref().map_or_else(|| detail.to_owned(), |key| detail.replace(key, "[key]"))
    }
}

fn note(status: u16, detail: &str, question: Option<&Question<'_>>) -> Note {
    let says = |words: &[&str]| words.iter().any(|word| detail.contains(word));
    let model_refused = |q: &Question| Note::new("agent_model_refused").with("model", q.model);
    let bad_request = matches!(status, 400 | 404 | 422);

    match (status, question) {
        (403, Some(q)) if says(&["model"]) => model_refused(q),
        (401 | 403, _) => Note::new("agent_signed_out"),
        // xAI and Google answer 400 to a wrong key.
        (400, _) if says(&["api key", "api_key"]) => Note::new("agent_signed_out"),
        (429, _) if says(&["capacity", "overloaded"]) => Note::new("agent_overloaded"),
        (402 | 429, _) => Note::new("agent_limited"),
        (400, _) if says(&["usage limit", "spend limit", "credit balance", "billing"]) => Note::new("agent_limited"),
        (408 | 500.., _) => Note::new("agent_overloaded"),
        (413, _) => Note::new("agent_context_full"),
        _ if bad_request
            && says(&["too long", "context length", "context_length", "context window", "token count"]) =>
        {
            Note::new("agent_context_full")
        }
        (400, _) if says(&["policy"]) => Note::new("agent_declined"),
        (_, Some(q)) if bad_request && says(&["effort", "thinking", "reasoning"]) && q.effort.is_some() => {
            Note::new("agent_effort_refused").with("effort", q.effort.unwrap_or_default())
        }
        (404, Some(q)) if says(&["model"]) => model_refused(q),
        (_, Some(q))
            if bad_request
                && says(&["model"])
                && says(&[
                    "not found",
                    "not exist",
                    "invalid model",
                    "unknown model",
                    "not a valid",
                    "not available",
                ]) =>
        {
            model_refused(q)
        }
        (300..400 | 404, _) => Note::new("agent_unreachable"),
        _ => Note::new("agent_failed"),
    }
}

/// HTTP status an error would have had, for those sent once the answer has started.
pub(super) fn status_of(error: &Value) -> u16 {
    if let Some(code) = error["code"].as_u64() {
        return u16::try_from(code).unwrap_or(500);
    }
    let name = format!("{} {}", error["type"], error["code"]);
    let is = |words: &[&str]| words.iter().any(|word| name.contains(word));
    match () {
        () if is(&["rate_limit", "quota", "billing"]) => 429,
        () if is(&["authentication", "permission"]) => 401,
        () if is(&["invalid", "not_found", "policy", "context_length"]) => 400,
        () => 500,
    }
}

/// Nothing answers. Only a custom server has an address to check.
pub(super) fn unreachable(vendor: Vendor) -> AgentError {
    if vendor == Vendor::Custom { failed("agent_no_answer") } else { failed("agent_unreachable") }
}

/// Adds the version when the address has none: `http://localhost:11434` and `…/v1` are the same server.
fn base(vendor: Vendor, address: &str) -> Option<Url> {
    let mut url = Url::parse(address).ok().filter(|url| matches!(url.scheme(), "http" | "https"))?;
    url.set_query(None);
    url.set_fragment(None);
    let versioned = url.path().split('/').any(|part| {
        let mut chars = part.chars();
        chars.next() == Some('v') && chars.next().is_some_and(|c| c.is_ascii_digit())
    });
    if !versioned {
        let version = if vendor == Vendor::Google { "v1beta" } else { "v1" };
        url.path_segments_mut().ok()?.pop_if_empty().push(version);
    }
    Some(url)
}

/// The body, or what arrived of its first `max` bytes.
async fn text(mut response: Response, max: usize) -> String {
    let mut body = Vec::new();
    while body.len() < max
        && let Ok(Some(chunk)) = response.chunk().await
    {
        body.extend_from_slice(&chunk);
    }
    String::from_utf8_lossy(&body).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn based(address: &str) -> Option<String> {
        base(Vendor::Custom, address).map(|url| url.to_string())
    }

    #[test]
    fn addresses_are_accepted_as_people_type_them() {
        for address in ["http://localhost:11434", "http://localhost:11434/", "http://localhost:11434/v1"] {
            assert!(based(address).unwrap().starts_with("http://localhost:11434/v1"), "{address}");
        }
        assert_eq!(based("https://host/api/").as_deref(), Some("https://host/api/v1"));
        assert_eq!(based("https://host/api/paas/v4").as_deref(), Some("https://host/api/paas/v4"));
        assert_eq!(based("https://host/v1?x=1#y").as_deref(), Some("https://host/v1"));
        for address in ["localhost:11434", "file:///etc/passwd", "ftp://host", ""] {
            assert_eq!(based(address), None, "{address}");
        }
    }

    #[test]
    fn paths_are_joined_once_and_escaped() {
        let target = Target { base_url: Some("http://host/v1/".into()), key: None };
        let api = Endpoint::new(Vendor::Custom, &target).unwrap_or_else(|_| panic!("valid address"));
        assert_eq!(api.url(&["chat", "completions"]).as_str(), "http://host/v1/chat/completions");
        assert_eq!(api.url(&["models", "../keys?x"]).as_str(), "http://host/v1/models/..%2Fkeys%3Fx");
    }

    #[test]
    fn a_key_never_reaches_the_log() {
        let target = Target { base_url: None, key: Some(" sk-secret\n".into()) };
        let api = Endpoint::new(Vendor::Openai, &target).unwrap_or_else(|_| panic!("valid address"));
        assert_eq!(api.redact("wrong key: sk-secret."), "wrong key: [key].");
        let request = api.sign(api.client.get(api.url(&["models"]))).unwrap_or_else(|_| panic!("valid key"));
        assert!(!format!("{request:?}").contains("sk-secret"));
        assert_eq!(request.build().unwrap().headers()["authorization"], "Bearer sk-secret");
    }

    #[test]
    fn errors_say_what_to_do() {
        let q = Question { model: "m-1", effort: Some("max"), system: "", prompt: "", web: true };
        for (status, detail, code) in [
            (401, "", "agent_signed_out"),
            (400, "Incorrect API key provided", "agent_signed_out"),
            (400, "API key not valid. Please pass a valid API key.", "agent_signed_out"),
            (403, "This key has no access to model m-1", "agent_model_refused"),
            (402, "Out of credits", "agent_limited"),
            (429, "Rate limit exceeded", "agent_limited"),
            (429, "Not enough capacity available for this request", "agent_overloaded"),
            (400, "Your credit balance is too low", "agent_limited"),
            (400, "prompt is too long: 300000 tokens > 200000 maximum", "agent_context_full"),
            (400, "This model's maximum context length is 8192 tokens", "agent_context_full"),
            (
                400,
                "Unsupported value: 'reasoning.effort' does not support 'max' with this model.",
                "agent_effort_refused",
            ),
            (404, "The model `m-1` does not exist or you do not have access to it.", "agent_model_refused"),
            (400, "Invalid model: m-1", "agent_model_refused"),
            (404, "", "agent_unreachable"),
            (302, "", "agent_unreachable"),
            (529, "Overloaded", "agent_overloaded"),
            (400, "messages: field required", "agent_failed"),
        ] {
            assert_eq!(note(status, &detail.to_lowercase(), Some(&q)).code, code, "{status} {detail}");
        }
        assert_eq!(note(404, "model not found", None).code, "agent_unreachable", "no model was asked for");
    }
}
