//! The contract between the server, its crates and the web app.
//!
//! Everything that crosses the HTTP boundary is defined here once. `cargo test -p agora-types`
//! regenerates `web/src/lib/types.gen.ts`, so the web app can never drift from the server.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Milliseconds since the Unix epoch.
pub type Millis = i64;

/// Rounds of a debate: first answers, attacks, last word. Without a round of attacks there is no debate.
pub const MIN_ROUNDS: u8 = 2;
pub const MAX_ROUNDS: u8 = 5;

macro_rules! wire_enum {
    ($($(#[$meta:meta])* pub enum $name:ident { $($variant:ident = $text:literal),+ $(,)? })*) => {$(
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize, TS)]
        #[ts(export, export_to = "types.gen.ts")]
        $(#[$meta])*
        pub enum $name { $(#[serde(rename = $text)] $variant),+ }

        impl $name {
            pub const ALL: &'static [Self] = &[$(Self::$variant),+];

            /// The value stored in the database and sent over the wire.
            pub const fn as_str(self) -> &'static str {
                match self { $(Self::$variant => $text),+ }
            }
        }

        impl std::str::FromStr for $name {
            type Err = UnknownValue;

            fn from_str(s: &str) -> Result<Self, UnknownValue> {
                match s { $($text => Ok(Self::$variant),)+ _ => Err(UnknownValue(s.to_owned())) }
            }
        }

        impl std::fmt::Display for $name {
            fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str(self.as_str())
            }
        }
    )*};
}

/// A stored or received value that matches no variant.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UnknownValue(pub String);

impl std::fmt::Display for UnknownValue {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "unknown value: {}", self.0)
    }
}
impl std::error::Error for UnknownValue {}

wire_enum! {
    pub enum Locale {
        En = "en",
        Fr = "fr",
    }

    /// Computed from the debates and the decision: nobody sets it, and it is never stored.
    pub enum QuestionState {
        Debating = "debating",
        YourTurn = "your_turn",
        Decided = "decided",
    }

    /// `concluding`: every model has spoken, the result is being written.
    pub enum DebateStatus {
        Running = "running",
        Concluding = "concluding",
        Done = "done",
        Stopped = "stopped",
        Error = "error",
    }

    pub enum TurnStatus {
        Pending = "pending",
        Writing = "writing",
        Done = "done",
        Stopped = "stopped",
        Error = "error",
    }

    /// `first`: without seeing the others. `last_word`: what is left after the attacks. `answer`: one model asked alone.
    pub enum Move {
        First = "first",
        Attack = "attack",
        LastWord = "last_word",
        Answer = "answer",
    }

    pub enum Stand {
        For = "for",
        Unsure = "unsure",
        Against = "against",
    }

    /// Where the models ended up.
    pub enum Agreement {
        Agree = "agree",
        Partly = "partly",
        Split = "split",
    }

    /// Who makes the models. `custom` is any OpenAI-compatible server (Ollama, vLLM, LM Studio…).
    pub enum Vendor {
        Anthropic = "anthropic",
        Openai = "openai",
        Google = "google",
        Meta = "meta",
        Xai = "xai",
        Mistral = "mistral",
        Openrouter = "openrouter",
        Custom = "custom",
    }

    /// `subscription`: the vendor's command line tool, signed in on the host. `api_key`: the vendor's HTTP API.
    pub enum Access {
        Subscription = "subscription",
        ApiKey = "api_key",
    }

    /// `ok`: ready. `limited`: out of quota. `signed_out`: the tool or the key is refused. `missing`: not installed.
    /// `unreachable`: no answer.
    pub enum ProviderState {
        Unchecked = "unchecked",
        Ok = "ok",
        Limited = "limited",
        SignedOut = "signed_out",
        Missing = "missing",
        Unreachable = "unreachable",
    }

    /// `starting`: no address yet. `waiting`: for the person. `checking`: the tool, then Agora, look at what they did.
    pub enum SignInStep {
        Starting = "starting",
        Waiting = "waiting",
        Checking = "checking",
        Done = "done",
        Failed = "failed",
    }
}

/// A sentence for people, kept as a code and its values so every reader sees it in their own language.
/// The web app looks `code` up in `errors.<code>`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct Note {
    pub code: String,
    #[serde(default)]
    pub params: BTreeMap<String, String>,
}

/// Body of every failed request. `message` is the English text, for people calling the API directly.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct ApiError {
    pub error: Note,
    pub message: String,
}

/* ---------- People ---------- */

/// Shortest password accepted, in characters.
pub const MIN_PASSWORD: u32 = 10;

/// Someone with an account. Only a server that other machines reach has any: alone on a computer, nobody signs in.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct Person {
    pub id: String,
    pub name: String,
    pub email: String,
    /// Manages the people and the models.
    pub admin: bool,
    pub created_at: Millis,
    /// Last seen, to the minute.
    pub seen_at: Option<Millis>,
    /// Can no longer come in. Still listed, so that what this person did keeps a name.
    pub removed: bool,
}

/// `GET /api/me`, the first thing the web app reads. Anyone may ask.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct Me {
    /// People sign in here. `false` on one's own computer.
    pub accounts: bool,
    /// Accounts, but nobody has one yet: the server prints the link that creates the first.
    pub empty: bool,
    /// Who is signed in.
    pub person: Option<Person>,
    /// This person has a key for Claude Code and other tools.
    pub has_key: bool,
}

#[derive(Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct Credentials {
    pub email: String,
    pub password: String,
}

/// What a link opens, shown before anything is typed.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct LinkInfo {
    /// Whose password it changes. `null`: it creates an account.
    pub person: Option<Person>,
}

/// Creates an account, or changes a password: then `name` and `email` are left out.
#[derive(Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct LinkUse {
    #[serde(default)]
    #[ts(optional)]
    pub name: Option<String>,
    #[serde(default)]
    #[ts(optional)]
    pub email: Option<String>,
    pub password: String,
}

/// A link to send to someone. It is only readable here: the server keeps its digest.
#[derive(Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct NewLink {
    /// `/join/…`, to put after the address of the server.
    pub path: String,
    pub expires_at: Millis,
}

#[derive(Clone, Default, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase", default)]
#[ts(optional_fields)]
pub struct MePatch {
    pub name: Option<String>,
    pub password: Option<PasswordChange>,
}

#[derive(Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct PasswordChange {
    pub current: String,
    pub next: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct PersonPatch {
    pub admin: bool,
}

/// For Claude Code and other tools, sent as `X-Agora-Key`. Only readable here.
#[derive(Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct NewKey {
    pub key: String,
}

/* ---------- Settings ---------- */

/// `locale` and `about` belong to whoever is signed in. `rounds` is the same for everyone.

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    /// `null` until somebody chooses one: the web app then saves the browser's.
    pub locale: Option<Locale>,
    /// From 2 to 5.
    pub rounds: u8,
    /// What every model should know about the person, sent with each question.
    pub about: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase", default)]
#[ts(optional_fields)]
pub struct SettingsPatch {
    pub locale: Option<Locale>,
    pub rounds: Option<u8>,
    pub about: Option<String>,
}

/* ---------- Models ---------- */

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct Model {
    pub id: String,
    pub name: String,
    /// As given by the vendor, never translated.
    pub description: String,
    /// Reasoning levels, weakest first, as the tool or the API lists them. Empty: it lists none, and the model uses its own.
    pub efforts: Vec<String>,
    pub default_effort: Option<String>,
    /// An older version, listed apart.
    pub legacy: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct Limit {
    /// Length of the window in minutes: 300 is five hours, 10080 a week.
    pub window_minutes: Option<i64>,
    pub used_percent: f64,
    pub resets_at: Option<Millis>,
}

/// A way to reach models: a signed-in command line tool, or an API key.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct Provider {
    pub id: String,
    pub vendor: Vendor,
    pub access: Access,
    pub label: String,
    /// Only for `custom`.
    pub base_url: Option<String>,
    /// Last characters of the key, so people recognise it.
    pub key_hint: Option<String>,
    pub state: ProviderState,
    /// Why it is not `ok`, and what to do.
    pub detail: Option<Note>,
    /// Plan of the account when the vendor says it: "Claude Team", "plus"…
    pub plan: Option<String>,
    pub limits: Vec<Limit>,
    pub models: Vec<Model>,
    /// Model used when an agent does not pick one.
    pub default_model: Option<String>,
    /// To paste in a terminal, for a tool that is not installed.
    pub install_command: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct NewProvider {
    pub vendor: Vendor,
    pub key: Option<String>,
    #[serde(default)]
    pub base_url: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct ProviderPatch {
    /// Empty for a server that needs none.
    pub key: String,
}

/// A sign-in to a plan: the tool of the vendor runs its own command, and the person follows it from the app.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct SignIn {
    pub step: SignInStep,
    /// Page of the vendor to open, always `https`.
    pub url: Option<String>,
    /// To type on that page, or to compare with the one it shows.
    pub code: Option<String>,
    /// The page gives a code to bring back here.
    pub wants_code: bool,
    /// The last lines of the tool, at most 2000 characters: help when something unexpected happens.
    pub said: String,
    /// Why it failed or, while it waits, why the last answer was not enough.
    pub error: Option<Note>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct SignInAnswer {
    /// What the page gave, on one line.
    pub text: String,
}

/// A participant: a model, and how hard it thinks.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct Agent {
    pub id: String,
    pub name: String,
    pub provider_id: String,
    pub vendor: Vendor,
    /// `null`: the provider's default.
    pub model: Option<String>,
    pub effort: Option<String>,
    pub enabled: bool,
    /// Enabled, and its provider answers.
    pub available: bool,
    pub unavailable: Option<Note>,
    /// Removed. Still listed, so that the debates it took part in keep its name.
    pub deleted: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct NewAgent {
    pub name: String,
    pub provider_id: String,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub effort: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase", default)]
#[ts(optional_fields)]
pub struct AgentPatch {
    pub name: Option<String>,
    #[serde(deserialize_with = "present")]
    #[ts(optional = nullable, as = "Option<String>")]
    pub model: Option<Option<String>>,
    #[serde(deserialize_with = "present")]
    #[ts(optional = nullable, as = "Option<String>")]
    pub effort: Option<Option<String>>,
    pub enabled: Option<bool>,
}

/* ---------- Questions ---------- */

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct QuestionSummary {
    pub id: String,
    /// Its address: `/q/12`. Never given twice.
    pub number: i64,
    pub title: String,
    pub state: QuestionState,
    /// Where the last debate with a result ended up, in one sentence. Without any, what a model asked alone said last.
    pub answer: Option<String>,
    pub decision: Option<String>,
    /// Id of the person who asked. `null` where nobody signs in, here and below.
    pub asked_by: Option<String>,
    pub created_at: Millis,
    pub updated_at: Millis,
    /// Out of the list, and read-only until it is restored.
    pub deleted_at: Option<Millis>,
    pub deleted_by: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct Question {
    #[serde(flatten)]
    pub summary: QuestionSummary,
    /// Markdown, or empty.
    pub context: String,
    /// The option the decision was taken from. `null`: the person's own words.
    pub decision_from: Option<Choice>,
    pub decided_at: Option<Millis>,
    pub decided_by: Option<String>,
    /// Oldest first.
    pub debates: Vec<Debate>,
}

impl Question {
    /// The debate under way: there is one at most.
    pub fn running(&self) -> Option<&Debate> {
        self.debates.iter().find(|debate| debate.ended_at.is_none())
    }
}

/// An option of a result.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct Choice {
    pub debate_id: String,
    /// Its place in `result.options`, from 0.
    pub option: usize,
}

/// Creates a question and starts its first debate.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct NewQuestion {
    /// 300 characters at most.
    pub title: String,
    /// Markdown, 24,000 characters at most.
    #[serde(default)]
    pub context: String,
    /// Left out: every agent that is enabled and available.
    #[serde(default)]
    #[ts(optional)]
    pub agent_ids: Option<Vec<String>>,
}

/// Starts again with what was said so far. A single agent answers alone, without a result.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct GoAgain {
    /// A fact or an objection. It may be empty.
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    #[ts(optional)]
    pub agent_ids: Option<Vec<String>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct DecisionInput {
    /// Empty with a `choice`: the title of the option is the decision.
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    #[ts(optional)]
    pub choice: Option<Choice>,
}

/* ---------- Debates ---------- */

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct SkippedAgent {
    pub agent_id: String,
    pub reason: Note,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct Debate {
    pub id: String,
    pub question_id: String,
    /// What the person added. Empty for the first debate.
    pub text: String,
    /// Who started it.
    pub asked_by: Option<String>,
    /// Who stopped it before its end.
    pub stopped_by: Option<String>,
    pub agent_ids: Vec<String>,
    /// Agents left out because they could not answer.
    pub skipped: Vec<SkippedAgent>,
    pub rounds: u8,
    /// Current round, from 1.
    pub round: u8,
    pub status: DebateStatus,
    /// In the order they were started.
    pub turns: Vec<Turn>,
    pub result: Option<DebateResult>,
    pub error: Option<Note>,
    pub created_at: Millis,
    pub ended_at: Option<Millis>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct Turn {
    pub id: String,
    pub debate_id: String,
    pub question_id: String,
    pub agent_id: String,
    /// From 1.
    pub round: u8,
    pub kind: Move,
    pub status: TurnStatus,
    /// The position in one sentence. Not for an `attack`.
    pub claim: Option<String>,
    /// Only for an `attack`.
    pub against: Option<Against>,
    /// Only for a `last_word`.
    pub dropped: Vec<Dropped>,
    /// Markdown.
    pub text: String,
    pub error: Option<Note>,
    pub created_at: Millis,
    pub ended_at: Option<Millis>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct Against {
    pub agent_id: String,
    /// Exact words of an earlier turn of that agent. `null` when they were not found there.
    pub quote: Option<String>,
    /// Why it breaks, in one sentence.
    pub why: String,
}

/// Something a model no longer defends.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct Dropped {
    pub what: String,
    pub because: String,
    /// The agent whose attack did it.
    pub moved_by: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct DebateResult {
    pub agreement: Agreement,
    /// One sentence.
    pub answer: String,
    /// Short markdown.
    pub why: String,
    /// Read from the turns, not written by a model. Only the agents who moved.
    pub changed: Vec<Changed>,
    /// One to four, the best supported first.
    pub options: Vec<Opt>,
    pub disagreements: Vec<Disagreement>,
    /// What to verify before acting, three at most.
    pub check: Vec<String>,
}

/// What an agent said first, and what it says now.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct Changed {
    pub agent_id: String,
    pub before: String,
    pub after: String,
    pub dropped: Vec<Dropped>,
}

/// Something the person could do.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct Opt {
    pub title: String,
    pub detail: String,
    pub stands: Vec<StandOf>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct StandOf {
    pub agent_id: String,
    pub stand: Stand,
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct Disagreement {
    pub about: String,
    pub sides: Vec<Side>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct Side {
    pub agent_ids: Vec<String>,
    pub view: String,
}

/* ---------- Live events ---------- */

/// Pushed by `GET /api/stream`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(tag = "type", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub enum Event {
    /// Created or changed. With `deletedAt`, it left the list and can be restored.
    Question {
        question: QuestionSummary,
    },
    /// Erased for good.
    Gone {
        id: String,
    },
    /// Started or changed, with its turns.
    Debate {
        debate: Box<Debate>,
    },
    Turn {
        turn: Box<Turn>,
    },
    /// The next words of a turn being written: `text` follows what the client has when `at` is its length.
    Delta {
        turn_id: String,
        debate_id: String,
        question_id: String,
        /// Length of the text before it, in UTF-16 units: what `length` says in a browser.
        at: usize,
        text: String,
    },
    /// Agents changed, or whether they are available.
    Agents,
    Providers,
    /// A sign-in moved on: read it again. Its address and its code only go to whoever asks.
    SignIn {
        provider_id: String,
    },
    Settings,
    /// Someone came, left, or changed their name.
    People,
    /// Events may have been missed: read everything again.
    Resync,
}

impl Settings {
    /// Whoever writes something needs a language, even when nobody chose one.
    pub fn language(&self) -> Locale {
        self.locale.unwrap_or(Locale::En)
    }
}

impl Note {
    pub fn new(code: &str) -> Self {
        Self { code: code.to_owned(), params: BTreeMap::new() }
    }

    #[must_use]
    pub fn with(mut self, key: &str, value: impl ToString) -> Self {
        self.params.insert(key.to_owned(), value.to_string());
        self
    }
}

/// Tells an absent field (`None`) from an explicit `null` (`Some(None)`).
fn present<'de, T, D>(d: D) -> Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: serde::Deserializer<'de>,
{
    Option::deserialize(d).map(Some)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_patch_tells_absent_from_null() {
        let absent: AgentPatch = serde_json::from_str("{}").unwrap();
        let null: AgentPatch = serde_json::from_str(r#"{"model":null}"#).unwrap();
        assert_eq!((absent.model, null.model), (None, Some(None)));
    }

    #[test]
    fn events_are_tagged_and_camel_cased() {
        let event = Event::Delta {
            turn_id: "t".into(),
            debate_id: "d".into(),
            question_id: "q".into(),
            at: 3,
            text: "hi".into(),
        };
        let json = r#"{"type":"delta","turnId":"t","debateId":"d","questionId":"q","at":3,"text":"hi"}"#;
        assert_eq!(serde_json::to_string(&event).unwrap(), json);
    }

    #[test]
    fn enums_round_trip_through_text() {
        for kind in Move::ALL {
            assert_eq!(kind.as_str().parse::<Move>().unwrap(), *kind);
            assert_eq!(serde_json::to_string(kind).unwrap(), format!("\"{kind}\""));
        }
        assert!("nope".parse::<Move>().is_err());
    }
}
