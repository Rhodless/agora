//! The contract between the server, its crates and the web app.
//!
//! Everything that crosses the HTTP boundary is defined here once. `cargo test -p agora-types`
//! regenerates `web/src/lib/types.gen.ts`, so the web app can never drift from the server.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Milliseconds since the Unix epoch.
pub type Millis = i64;

/// Mention id that summons every available agent and opens a debate: `<@agents>`.
pub const ALL_AGENTS: &str = "agents";
/// Longest debate, in rounds.
pub const MAX_ROUNDS: u8 = 6;
pub const MIN_PASSWORD: usize = 10;
/// Messages returned by one page of a conversation.
pub const MESSAGE_PAGE: usize = 60;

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
        Es = "es",
        De = "de",
        It = "it",
        Pt = "pt",
        Ja = "ja",
        Zh = "zh",
    }

    /// Stage of a problem: what Agora understands of a [`Status`], whose name and look belong to the workspace.
    pub enum StatusKind {
        Open = "open",
        Debating = "debating",
        ToDecide = "to_decide",
        Decided = "decided",
        Dropped = "dropped",
    }

    pub enum SolutionStatus {
        Proposed = "proposed",
        Compromise = "compromise",
        Chosen = "chosen",
        Rejected = "rejected",
    }

    pub enum VoteValue {
        Approve = "approve",
        Reserve = "reserve",
        Reject = "reject",
    }

    pub enum Role {
        Admin = "admin",
        Member = "member",
    }

    pub enum UserStatus {
        Invited = "invited",
        Active = "active",
        Disabled = "disabled",
    }

    pub enum ActorKind {
        User = "user",
        Agent = "agent",
        System = "system",
    }

    pub enum MessageStatus {
        Pending = "pending",
        Streaming = "streaming",
        Done = "done",
        Error = "error",
        Stopped = "stopped",
    }

    /// `text`: a message or a direct answer. `position`: an agent speaking in a debate. `debate`: the debate card, then
    /// its consensus.
    pub enum MessageKind {
        Text = "text",
        Position = "position",
        Debate = "debate",
    }

    pub enum DebateStatus {
        Running = "running",
        Synthesizing = "synthesizing",
        Done = "done",
        Stopped = "stopped",
        Error = "error",
    }

    /// `agreement`: the final answers lead to the same decision. `compromise`: someone gave up its own answer for another.
    /// `disagreement`: no common position.
    pub enum Outcome {
        Agreement = "agreement",
        Compromise = "compromise",
        Disagreement = "disagreement",
    }

    pub enum NotificationKind {
        Mention = "mention",
        Reply = "reply",
        Debate = "debate",
        Answer = "answer",
        Assigned = "assigned",
    }

    pub enum DraftStatus {
        Writing = "writing",
        Done = "done",
        Stopped = "stopped",
        Error = "error",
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

    /// `none`: a single person on this machine, no account. `email`: a team that signs in with its company email.
    pub enum SignInMode {
        None = "none",
        Email = "email",
    }

    /// Who may join a team: people with an invitation, or anyone who proves an address in one of its domains.
    pub enum JoinPolicy {
        Invite = "invite",
        Domain = "domain",
    }

    /// `owner`: nobody owns this instance yet. `configure`: the owner is still going through the setup. `done`: ready.
    pub enum SetupStage {
        Owner = "owner",
        Configure = "configure",
        Done = "done",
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

/* ---------- Instance and setup ---------- */

/// What anyone may know before signing in.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct Instance {
    pub name: String,
    pub version: String,
    pub locale: Locale,
    pub setup: SetupStage,
    /// The setup link printed by the server must be used: the instance is reachable from the network.
    pub needs_setup_token: bool,
    /// The server accepts to run without sign-in for this caller: "Just me" can be offered.
    pub open_allowed: bool,
    pub sign_in: SignIn,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct SignIn {
    pub mode: SignInMode,
    /// Company domains, without the `@`. New members need an address in one of them; people already in keep theirs.
    pub domains: Vec<String>,
    pub join: JoinPolicy,
    /// Sign-in codes can be sent by email. Otherwise people use a password.
    pub email_codes: bool,
}

/// Checks the code of the setup link before asking for anything else.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct SetupToken {
    pub token: String,
}

/// First step of the setup: names the workspace and creates its owner, who is signed in at once.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct SetupOwner {
    #[serde(default)]
    pub token: Option<String>,
    pub locale: Locale,
    pub workspace_name: String,
    pub mode: SignInMode,
    #[serde(default)]
    pub domains: Vec<String>,
    #[serde(default)]
    pub join: Option<JoinPolicy>,
    pub name: String,
    /// Required when `mode` is `email`.
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub password: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct SignInUpdate {
    pub mode: SignInMode,
    #[serde(default)]
    pub domains: Vec<String>,
    pub join: JoinPolicy,
    /// Needed when the owner has none yet: turning a personal instance into a team.
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub password: Option<String>,
}

/// Outgoing mail server. The password is write-only.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct MailSettings {
    pub host: String,
    pub port: u16,
    pub username: String,
    pub from: String,
    pub has_password: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct MailUpdate {
    pub host: String,
    pub port: u16,
    pub username: String,
    pub from: String,
    #[serde(default)]
    pub password: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub workspace_name: String,
    pub locale: Locale,
    /// Rounds before the consensus is written, 1 to 6.
    pub debate_rounds: u8,
    /// Agent that writes the consensus. `null`: the first available one.
    pub synthesizer: Option<String>,
    /// What every agent should know about the team, sent with each call.
    pub context: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase", default)]
#[ts(optional_fields)]
pub struct SettingsPatch {
    pub workspace_name: Option<String>,
    pub locale: Option<Locale>,
    pub debate_rounds: Option<u8>,
    #[serde(deserialize_with = "present")]
    #[ts(optional = nullable, as = "Option<String>")]
    pub synthesizer: Option<Option<String>>,
    pub context: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct MailTest {
    pub to: String,
}

/* ---------- Signing in ---------- */

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct Login {
    pub email: String,
    pub password: String,
}

/// Asks for a sign-in code by email.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct CodeRequest {
    pub email: String,
    /// Language on the screen, for people who have not chosen one yet.
    #[serde(default)]
    #[ts(optional)]
    pub locale: Option<Locale>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct CodeAnswer {
    pub email: String,
    pub code: String,
    /// Language on the screen, kept on an account that has none yet.
    #[serde(default)]
    #[ts(optional)]
    pub locale: Option<Locale>,
}

/// What someone sees before choosing a password.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct Invitation {
    pub email: Option<String>,
    pub name: String,
    /// The account already exists: the link only changes its password.
    pub active: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct Acceptance {
    #[serde(default)]
    #[ts(optional)]
    pub name: Option<String>,
    pub password: String,
    /// Language on the screen, kept on an account that has none yet.
    #[serde(default)]
    #[ts(optional)]
    pub locale: Option<Locale>,
}

/* ---------- People ---------- */

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct User {
    pub id: String,
    /// `null` for the only person of an instance without sign-in.
    pub email: Option<String>,
    pub name: String,
    pub role: Role,
    pub status: UserStatus,
    /// Tag color key: gray, brown, orange, yellow, green, blue, purple, pink, red.
    pub color: String,
    /// Address of their picture, new each time it changes. `null`: their initial on their color.
    pub avatar: Option<String>,
    /// `null`: follows the workspace.
    pub locale: Option<Locale>,
    /// The first account. Nobody else can edit it.
    pub owner: bool,
    /// Otherwise this person signs in with a code sent by email, and cannot without a mail server.
    pub has_password: bool,
    pub created_at: Millis,
    pub last_seen_at: Option<Millis>,
}

/// What people change about themselves.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase", default)]
#[ts(optional_fields)]
pub struct MePatch {
    pub name: Option<String>,
    pub color: Option<String>,
    /// `null` follows the workspace again.
    #[serde(deserialize_with = "present")]
    #[ts(optional = nullable, as = "Option<Locale>")]
    pub locale: Option<Option<Locale>>,
    pub password: Option<PasswordChange>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct PasswordChange {
    /// Left out by someone who has no password yet: they need to have signed in recently, or get `sign_in_again`.
    #[serde(default)]
    #[ts(optional)]
    pub current: Option<String>,
    pub next: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct NewMember {
    pub email: String,
    pub name: String,
    pub role: Role,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase", default)]
#[ts(optional_fields)]
pub struct MemberPatch {
    pub name: Option<String>,
    pub role: Option<Role>,
    pub status: Option<UserStatus>,
}

/// Page where someone chooses a password. Works once.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct InviteLink {
    /// A path: the browser of the admin knows the address of the server better than the server does.
    pub link: String,
    /// Sent by email too. Otherwise the admin passes the link on.
    pub emailed: bool,
    /// Why the mail server did not send it. `null` when it did, or when there is none.
    pub email_error: Option<Note>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct Invited {
    pub user: User,
    #[serde(flatten)]
    pub link: InviteLink,
}

/// Key used by an outside tool (Claude Code, Codex…) through the MCP server.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct ApiToken {
    pub id: String,
    pub name: String,
    pub created_at: Millis,
    pub last_used_at: Option<Millis>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct NewToken {
    pub name: String,
}

/// The only answer that holds the key itself.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct CreatedToken {
    pub token: ApiToken,
    pub secret: String,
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
    /// Reasoning levels this model accepts, weakest first. Empty: it has none.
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
    /// Reasoning levels known for this provider, for a model id typed by hand.
    pub efforts: Vec<String>,
    /// Commands to paste in a terminal, for tools that are not installed or signed out.
    pub install_command: Option<String>,
    pub login_command: Option<String>,
    pub checked_at: Option<Millis>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct NewProvider {
    pub vendor: Vendor,
    #[serde(default)]
    pub label: Option<String>,
    pub key: Option<String>,
    #[serde(default)]
    pub base_url: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase", default)]
#[ts(optional_fields)]
pub struct ProviderPatch {
    pub label: Option<String>,
    pub key: Option<String>,
    pub base_url: Option<String>,
}

/// A participant: a model, how hard it thinks, and the part it plays.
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
    /// Its role in debates, added to the workspace context.
    pub instructions: String,
    pub timeout_s: u32,
    pub enabled: bool,
    pub position: u32,
    /// Enabled, and its provider answers.
    pub available: bool,
    pub unavailable: Option<Note>,
    /// Removed from the workspace. Still listed so that old messages keep their author.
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
    #[serde(default)]
    pub instructions: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase", default)]
#[ts(optional_fields)]
pub struct AgentPatch {
    pub name: Option<String>,
    pub provider_id: Option<String>,
    #[serde(deserialize_with = "present")]
    #[ts(optional = nullable, as = "Option<String>")]
    pub model: Option<Option<String>>,
    #[serde(deserialize_with = "present")]
    #[ts(optional = nullable, as = "Option<String>")]
    pub effort: Option<Option<String>>,
    pub instructions: Option<String>,
    pub timeout_s: Option<u32>,
    pub enabled: Option<bool>,
    pub position: Option<u32>,
}

/* ---------- Statuses and priorities ---------- */

/// Where a problem stands, in the words of the workspace.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// The built-in ones are called after their kind: `open`, `debating`…
    pub id: String,
    /// `null`: a built-in one never renamed. The web app translates it, from its id.
    pub name: Option<String>,
    pub kind: StatusKind,
    /// Tag color key, as in [`User::color`].
    pub color: String,
    /// Name of a glyph (`ICONS` in `web/src/lib/labels.tsx`), one emoji, or empty for none. An unknown name is a dot.
    pub icon: String,
    /// Place among all statuses, from 0. They are always grouped by kind, in the order of [`StatusKind`].
    pub position: u32,
    /// Problems that have it, archived ones included.
    pub count: u32,
}

/// Most urgent first.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct Priority {
    /// Built in: `urgent`, `high`, `medium`, `low`.
    pub id: String,
    /// `null`: a built-in one never renamed.
    pub name: Option<String>,
    pub color: String,
    pub icon: String,
    pub position: u32,
    /// Given to new problems. Exactly one is.
    pub default: bool,
    pub count: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct Labels {
    pub statuses: Vec<Status>,
    pub priorities: Vec<Priority>,
}

/// Added at the end of its kind.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct NewStatus {
    pub name: String,
    pub kind: StatusKind,
    pub color: String,
    pub icon: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase", default)]
#[ts(optional_fields)]
pub struct StatusPatch {
    /// `null` gives a built-in one its own words back.
    #[serde(deserialize_with = "present")]
    #[ts(optional = nullable, as = "Option<String>")]
    pub name: Option<Option<String>>,
    pub kind: Option<StatusKind>,
    pub color: Option<String>,
    pub icon: Option<String>,
    /// Place wanted among all statuses, itself taken out. Kept inside its kind. Without it, a new kind means its end.
    pub position: Option<u32>,
}

/// Added at the end: the least urgent.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct NewPriority {
    pub name: String,
    pub color: String,
    pub icon: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase", default)]
#[ts(optional_fields)]
pub struct PriorityPatch {
    #[serde(deserialize_with = "present")]
    #[ts(optional = nullable, as = "Option<String>")]
    pub name: Option<Option<String>>,
    pub color: Option<String>,
    pub icon: Option<String>,
    pub position: Option<u32>,
    /// `true` takes it from the current one. `false` changes nothing: there is always one.
    pub default: Option<bool>,
}

/* ---------- Problems ---------- */

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct ProblemSummary {
    pub id: String,
    pub number: i64,
    pub title: String,
    /// An emoji, or empty.
    pub icon: String,
    /// Id of a [`Status`].
    pub status: String,
    /// Id of a [`Priority`].
    pub priority: String,
    pub tags: Vec<String>,
    pub owner_id: Option<String>,
    pub created_by: String,
    pub created_at: Millis,
    pub updated_at: Millis,
    /// Out of the lists, and read-only until it is restored. Only `GET /api/problems?archived=true` lists these.
    pub archived_at: Option<Millis>,
    pub solution_count: u32,
    pub message_count: u32,
    pub favorite: bool,
    pub unread: bool,
    /// An agent is answering, debating or writing the page.
    pub busy: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct ProblemDetail {
    #[serde(flatten)]
    pub summary: ProblemSummary,
    /// TipTap document, or `null` when the page is empty.
    #[ts(type = "unknown")]
    pub body: serde_json::Value,
    pub body_version: i64,
    /// Final decision, markdown.
    pub decision: String,
    pub decided_at: Option<Millis>,
    pub solutions: Vec<Solution>,
    /// Latest page an agent was asked to write here. It outlives its questions, for the way back.
    pub draft: Option<Draft>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase", default)]
#[ts(optional_fields)]
pub struct ProblemPatch {
    pub title: Option<String>,
    pub icon: Option<String>,
    pub status: Option<String>,
    pub priority: Option<String>,
    pub tags: Option<Vec<String>>,
    #[serde(deserialize_with = "present")]
    #[ts(optional = nullable, as = "Option<String>")]
    pub owner_id: Option<Option<String>>,
    pub decision: Option<String>,
    /// Texts the person had on screen when saving, by field: refuses to overwrite a change they never saw (409).
    #[ts(optional, type = "Record<string, unknown>")]
    pub seen: Option<BTreeMap<String, serde_json::Value>>,
}

/// Saves the page. 409 `page_changed` when `bodyVersion` is not the current one.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct BodyUpdate {
    #[ts(type = "unknown")]
    pub body: serde_json::Value,
    pub body_text: String,
    pub body_version: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct BodySaved {
    pub body_version: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct Vote {
    pub voter_kind: ActorKind,
    pub voter_id: String,
    pub value: VoteValue,
    pub comment: String,
    pub created_at: Millis,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct FavoriteInput {
    pub on: bool,
}

/// `value: null` takes the vote back. Leaving it out is an error, so that nobody loses a vote to a typo.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct VoteInput {
    #[serde(deserialize_with = "Option::deserialize")]
    pub value: Option<VoteValue>,
    #[serde(default)]
    pub comment: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct Solution {
    pub id: String,
    pub problem_id: String,
    pub title: String,
    /// Markdown.
    pub summary: String,
    pub pros: Vec<String>,
    pub cons: Vec<String>,
    /// What had to be given up for the solution to pass.
    pub compromise: String,
    pub status: SolutionStatus,
    pub author_kind: ActorKind,
    pub author_id: String,
    pub debate_id: Option<String>,
    pub position: u32,
    pub votes: Vec<Vote>,
    pub created_at: Millis,
    pub updated_at: Millis,
}

/// Creates a solution (`title` required) or changes one.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase", default)]
#[ts(optional_fields)]
pub struct SolutionPatch {
    pub title: Option<String>,
    pub summary: Option<String>,
    pub pros: Option<Vec<String>>,
    pub cons: Option<Vec<String>>,
    pub compromise: Option<String>,
    pub status: Option<SolutionStatus>,
    pub position: Option<u32>,
    #[ts(optional, type = "Record<string, unknown>")]
    pub seen: Option<BTreeMap<String, serde_json::Value>>,
}

/* ---------- A page written by an agent ---------- */

/// A page being written by an agent, then what is left of it: its questions, and the way back.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    pub agent_id: String,
    pub status: DraftStatus,
    /// What the person asked for, kept when the agent fails.
    pub prompt: String,
    /// Title and markdown written so far. Empty once they are on the page. They stay when the page could not take them:
    /// the agent was cut, or someone edited meanwhile. The app then offers to add `text` at the end.
    pub title: String,
    pub text: String,
    /// Three at most, empty once answered or skipped. With an `error`, those whose answers were not used: the page is as
    /// it was, and they can be sent again.
    pub questions: Vec<DraftQuestion>,
    pub error: Option<Note>,
    pub started_by: String,
    /// Nobody has changed what the agent wrote since: `POST …/draft/undo` puts back what was there.
    pub undoable: bool,
    pub created_at: Millis,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct DraftQuestion {
    /// One line of markdown: it may link to a problem that looks the same.
    pub question: String,
    /// Two to four short answers to choose from.
    pub suggestions: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct NewDraft {
    pub agent_id: String,
    pub prompt: String,
    /// Two or three starting solutions are wanted too.
    pub solutions: bool,
    /// Answers to the questions of the draft before this one: the page is written again with them.
    #[serde(default)]
    pub answers: Vec<DraftAnswer>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct DraftAnswer {
    pub question: String,
    pub answer: String,
}

/* ---------- Conversation ---------- */

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct Reaction {
    pub emoji: String,
    pub user_ids: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct ReactionInput {
    pub emoji: String,
    /// Whether the reaction is there afterwards: the same request twice changes nothing more.
    pub on: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct Actor {
    pub kind: ActorKind,
    pub id: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct ThreadSummary {
    pub count: u32,
    pub last_at: Millis,
    pub participants: Vec<Actor>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct Message {
    pub id: String,
    pub problem_id: String,
    /// Root message of the thread, or `null` in the main conversation.
    pub thread_id: Option<String>,
    pub author_kind: ActorKind,
    /// User id, agent id, or `agents` for a debate card.
    pub author_id: String,
    pub kind: MessageKind,
    pub status: MessageStatus,
    /// Markdown with `<@id>` mentions. Empty once deleted.
    pub text: String,
    pub error: Option<Note>,
    /// Debate round, from 1, when `kind` is `position`.
    pub round: Option<u8>,
    pub debate: Option<Debate>,
    /// Message being answered: used to retry.
    pub reply_to: Option<String>,
    pub reactions: Vec<Reaction>,
    pub thread: Option<ThreadSummary>,
    pub created_at: Millis,
    pub edited_at: Option<Millis>,
    pub deleted: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct NewMessage {
    pub text: String,
    #[serde(default)]
    pub thread_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct MessageEdit {
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct TypingInput {
    pub problem_id: String,
    #[serde(default)]
    pub thread_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct Thread {
    pub root: Message,
    pub replies: Vec<Message>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct AgentVote {
    pub agent_id: String,
    pub value: VoteValue,
    pub comment: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct Proposal {
    pub title: String,
    pub summary: String,
    pub pros: Vec<String>,
    pub cons: Vec<String>,
    pub compromise: String,
    pub votes: Vec<AgentVote>,
    /// Solution created on the page once adopted.
    pub adopted_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct AdoptInput {
    /// Place of the proposal in the consensus, from 0.
    pub index: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct Consensus {
    pub outcome: Outcome,
    /// The answer in one sentence.
    pub headline: String,
    /// Short markdown.
    pub text: String,
    /// What stays open, one line each, naming who holds the position.
    pub disagreements: Vec<String>,
    pub proposals: Vec<Proposal>,
}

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
    pub problem_id: String,
    /// The debate card in the conversation.
    pub message_id: String,
    pub question: String,
    pub agent_ids: Vec<String>,
    /// Agents left out of `@Agents` because they could not answer.
    pub skipped: Vec<SkippedAgent>,
    pub rounds: u8,
    /// Current round, from 1.
    pub round: u8,
    pub status: DebateStatus,
    pub synthesizer: Option<String>,
    pub consensus: Option<Consensus>,
    pub error: Option<Note>,
    pub started_by: String,
    pub created_at: Millis,
    pub ended_at: Option<Millis>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct Notification {
    pub id: String,
    pub kind: NotificationKind,
    pub problem_id: String,
    pub problem_title: String,
    pub problem_icon: String,
    pub message_id: Option<String>,
    pub thread_id: Option<String>,
    pub actor_kind: ActorKind,
    pub actor_id: String,
    /// Plain text.
    pub preview: String,
    pub created_at: Millis,
    pub read_at: Option<Millis>,
}

/// `ids: null` marks everything.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct MarkRead {
    pub ids: Option<Vec<String>>,
}

/* ---------- Search ---------- */

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct ProblemHit {
    pub id: String,
    pub title: String,
    pub icon: String,
    /// Id of a [`Status`].
    pub status: String,
    pub excerpt: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct SolutionHit {
    pub id: String,
    pub problem_id: String,
    pub problem_title: String,
    pub title: String,
    pub status: SolutionStatus,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct MessageHit {
    pub id: String,
    pub problem_id: String,
    pub problem_title: String,
    pub thread_id: Option<String>,
    pub author_kind: ActorKind,
    pub author_id: String,
    pub excerpt: String,
    pub created_at: Millis,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(rename_all = "camelCase")]
pub struct SearchResults {
    pub problems: Vec<ProblemHit>,
    pub solutions: Vec<SolutionHit>,
    pub messages: Vec<MessageHit>,
}

/* ---------- Live events ---------- */

/// Pushed by `GET /api/stream`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "types.gen.ts")]
#[serde(tag = "type", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub enum Event {
    Hello,
    Message {
        message: Box<Message>,
    },
    /// Text appended to a message being written.
    Delta {
        id: String,
        problem_id: String,
        thread_id: Option<String>,
        text: String,
    },
    /// The page an agent writes: sent when it starts, twice a second with everything written so far, and at its end.
    /// `null`: it was dismissed.
    Draft {
        problem_id: String,
        draft: Option<Box<Draft>>,
    },
    /// Text appended to `draft.text`.
    DraftDelta {
        problem_id: String,
        text: String,
    },
    MessageRemoved {
        id: String,
        problem_id: String,
        thread_id: Option<String>,
    },
    /// Statuses or priorities changed.
    Labels,
    /// The list of problems changed.
    Problems,
    Problem {
        id: String,
    },
    Notification {
        user_id: String,
    },
    Typing {
        problem_id: String,
        thread_id: Option<String>,
        user_id: String,
    },
    Users,
    /// Agents or providers changed.
    Agents,
    Settings,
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
pub fn present<'de, T, D>(d: D) -> Result<Option<Option<T>>, D::Error>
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
        let absent: ProblemPatch = serde_json::from_str("{}").unwrap();
        let null: ProblemPatch = serde_json::from_str(r#"{"ownerId":null}"#).unwrap();
        assert_eq!(absent.owner_id, None);
        assert_eq!(null.owner_id, Some(None));
    }

    #[test]
    fn events_are_tagged_and_camel_cased() {
        let event = Event::Delta { id: "m".into(), problem_id: "p".into(), thread_id: None, text: "hi".into() };
        assert_eq!(
            serde_json::to_string(&event).unwrap(),
            r#"{"type":"delta","id":"m","problemId":"p","threadId":null,"text":"hi"}"#
        );
    }

    #[test]
    fn enums_round_trip_through_text() {
        for status in StatusKind::ALL {
            assert_eq!(status.as_str().parse::<StatusKind>().unwrap(), *status);
            assert_eq!(serde_json::to_string(status).unwrap(), format!("\"{status}\""));
        }
        assert!("nope".parse::<StatusKind>().is_err());
    }
}
