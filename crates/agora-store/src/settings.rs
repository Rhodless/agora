use agora_types::*;
use rusqlite::{OptionalExtension, Transaction};
use serde::Serialize;
use serde::de::DeserializeOwned;

use crate::people::clean_name;
use crate::text::limited;
use crate::{Error, Result, Store, providers, row};

const MAX_CONTEXT: usize = 8000;

/// Everything that configures the instance.
#[derive(Debug, Clone)]
pub struct Config {
    pub settings: Settings,
    pub setup: SetupStage,
    pub mode: SignInMode,
    pub domains: Vec<String>,
    pub join: JoinPolicy,
    pub mail: Option<StoredMail>,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct StoredMail {
    pub host: String,
    pub port: u16,
    pub username: String,
    pub from: String,
    /// Sealed with the instance key.
    pub password: Option<String>,
}

impl Store {
    pub async fn config(&self) -> Result<Config> {
        self.read(|tx| {
            Ok(Config {
                settings: settings(tx)?,
                setup: read(tx, "setup")?.unwrap_or(SetupStage::Owner),
                mode: read(tx, "mode")?.unwrap_or(SignInMode::None),
                domains: read(tx, "domains")?.unwrap_or_default(),
                join: read(tx, "join")?.unwrap_or(JoinPolicy::Invite),
                mail: read(tx, "mail")?.flatten(),
            })
        })
        .await
    }

    pub async fn patch_settings(&self, patch: SettingsPatch) -> Result<Settings> {
        self.write(move |tx, events| {
            if let Some(name) = patch.workspace_name {
                write(tx, "workspace_name", clean_name(&name)?)?;
            }
            if let Some(locale) = patch.locale {
                write(tx, "locale", locale)?;
            }
            if let Some(rounds) = patch.debate_rounds {
                if !(1..=MAX_ROUNDS).contains(&rounds) {
                    return Err(Error::invalid("rounds_out_of_range").with("min", 1).with("max", MAX_ROUNDS));
                }
                write(tx, "debate_rounds", rounds)?;
            }
            if let Some(synthesizer) = patch.synthesizer {
                if let Some(id) = &synthesizer {
                    providers::live_agent(tx, id)?;
                }
                write(tx, "synthesizer", synthesizer)?;
            }
            if let Some(context) = patch.context {
                write(tx, "context", limited(&context, MAX_CONTEXT, "context_too_long")?)?;
            }
            events.push(Event::Settings);
            settings(tx)
        })
        .await
    }

    pub async fn set_setup(&self, stage: SetupStage) -> Result<()> {
        self.write(move |tx, events| {
            events.push(Event::Settings);
            write(tx, "setup", stage)
        })
        .await
    }

    /// Domains are normalised: lower case, no `@`, no duplicates. Sign-in by email is refused with `email_required`
    /// while the owner has no address: nobody could get back in.
    pub async fn set_sign_in(&self, mode: SignInMode, domains: Vec<String>, join: JoinPolicy) -> Result<()> {
        let domains = clean_domains(&domains)?;
        if mode == SignInMode::Email && join == JoinPolicy::Domain && domains.is_empty() {
            return Err(Error::invalid("domain_required"));
        }
        self.write(move |tx, events| {
            let locked_out = "SELECT EXISTS (SELECT 1 FROM users WHERE owner = 1 AND email IS NULL)";
            if mode == SignInMode::Email && tx.query_row(locked_out, [], |r| r.get(0))? {
                return Err(Error::invalid("email_required"));
            }
            write(tx, "mode", mode)?;
            write(tx, "domains", domains)?;
            write(tx, "join", join)?;
            events.push(Event::Settings);
            Ok(())
        })
        .await
    }

    pub async fn set_mail(&self, mail: Option<StoredMail>) -> Result<()> {
        self.write(move |tx, events| {
            events.push(Event::Settings);
            write(tx, "mail", mail)
        })
        .await
    }
}

pub(crate) fn settings(tx: &Transaction<'_>) -> Result<Settings> {
    Ok(Settings {
        workspace_name: read(tx, "workspace_name")?.unwrap_or_else(|| "Agora".to_owned()),
        locale: read(tx, "locale")?.unwrap_or(Locale::En),
        debate_rounds: read(tx, "debate_rounds")?.unwrap_or(3),
        synthesizer: read(tx, "synthesizer")?.flatten(),
        context: read(tx, "context")?.unwrap_or_default(),
    })
}

fn read<T: DeserializeOwned>(tx: &Transaction<'_>, key: &str) -> Result<Option<T>> {
    let mut query = tx.prepare_cached("SELECT value FROM config WHERE key = ?1")?;
    Ok(query.query_row([key], |r| row::json(r, "value")).optional()?)
}

fn write(tx: &Transaction<'_>, key: &str, value: impl Serialize) -> Result<()> {
    tx.execute("REPLACE INTO config (key, value) VALUES (?1, ?2)", (key, row::to_json(&value)))?;
    Ok(())
}

/// The consensus goes back to the first available agent when its writer leaves. Tells whether it did.
pub(crate) fn forget_synthesizer(tx: &Transaction<'_>, agent_id: &str) -> Result<bool> {
    let current = read::<Option<String>>(tx, "synthesizer")?.flatten();
    let leaves = current.as_deref() == Some(agent_id);
    if leaves {
        write(tx, "synthesizer", None::<String>)?;
    }
    Ok(leaves)
}

/// Mail providers open to anyone, under any country ending: `yahoo.fr`, `hotmail.co.uk`.
const PUBLIC_BRANDS: &[&str] = &[
    "aol",
    "gmail",
    "gmx",
    "googlemail",
    "hotmail",
    "live",
    "msn",
    "outlook",
    "rocketmail",
    "yahoo",
    "yandex",
    "ymail",
];
const PUBLIC_DOMAINS: &[&str] = &[
    "126.com",
    "163.com",
    "bluewin.ch",
    "comcast.net",
    "docomo.ne.jp",
    "duck.com",
    "fastmail.com",
    "free.fr",
    "hey.com",
    "icloud.com",
    "laposte.net",
    "libero.it",
    "mac.com",
    "mail.com",
    "mail.ru",
    "me.com",
    "naver.com",
    "orange.fr",
    "pm.me",
    "proton.me",
    "protonmail.com",
    "qq.com",
    "sapo.pt",
    "sfr.fr",
    "t-online.de",
    "tuta.com",
    "tutanota.com",
    "uol.com.br",
    "virgilio.it",
    "wanadoo.fr",
    "web.de",
    "zoho.com",
];

fn clean_domains(raw: &[String]) -> Result<Vec<String>> {
    let mut domains = Vec::with_capacity(raw.len());
    for domain in raw {
        let domain = domain.trim().trim_start_matches('@').to_ascii_lowercase();
        if !is_host_name(&domain) {
            return Err(Error::invalid("domain_invalid").with("domain", domain));
        }
        if is_public(&domain) {
            return Err(Error::invalid("domain_public").with("domain", domain));
        }
        if !domains.contains(&domain) {
            domains.push(domain);
        }
    }
    Ok(domains)
}

fn is_public(domain: &str) -> bool {
    let brand = domain.split_once('.').is_some_and(|(name, ending)| {
        // Endings are short (`com`, `co.uk`), so `live.acme.com` stays a company.
        PUBLIC_BRANDS.contains(&name) && ending.split('.').all(|label| label.len() <= 3)
    });
    brand || PUBLIC_DOMAINS.contains(&domain)
}

/// A full host name, as in an address: at least two labels, and not an IP address.
pub(crate) fn is_host_name(name: &str) -> bool {
    let label = |l: &str| {
        (1..=63).contains(&l.len())
            && l.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
            && !l.starts_with('-')
            && !l.ends_with('-')
    };
    let numeric = |l: &str| l.bytes().all(|b| b.is_ascii_digit());
    name.len() <= 253
        && name.split('.').all(label)
        && name.rsplit_once('.').is_some_and(|(_, ending)| ending.len() >= 2 && !numeric(ending))
}

#[cfg(test)]
mod tests {
    use std::pin::pin;
    use std::task::{Context, Waker};

    use super::*;
    use crate::{NewUser, UserPatch};

    fn owned(domains: &[&str]) -> Vec<String> {
        domains.iter().map(|d| (*d).to_owned()).collect()
    }

    #[tokio::test]
    async fn a_new_instance_has_sensible_defaults() {
        let config = Store::memory().unwrap().config().await.unwrap();
        let expected = Settings {
            workspace_name: "Agora".into(),
            locale: Locale::En,
            debate_rounds: 3,
            synthesizer: None,
            context: String::new(),
        };
        assert_eq!(config.settings, expected);
        assert_eq!((config.setup, config.mode, config.join), (SetupStage::Owner, SignInMode::None, JoinPolicy::Invite));
        assert!(config.domains.is_empty() && config.mail.is_none());
    }

    #[tokio::test]
    async fn a_patch_changes_only_what_it_names() {
        let store = Store::memory().unwrap();
        let mut events = store.events();
        let patch =
            SettingsPatch { workspace_name: Some("  Acme ".into()), debate_rounds: Some(6), ..Default::default() };
        store.patch_settings(patch).await.unwrap();
        assert_eq!(events.try_recv().unwrap(), Event::Settings);

        let after = store
            .patch_settings(SettingsPatch { context: Some("We ship.".into()), ..Default::default() })
            .await
            .unwrap();
        assert_eq!(
            (after.workspace_name.as_str(), after.debate_rounds, after.context.as_str()),
            ("Acme", 6, "We ship.")
        );
    }

    #[tokio::test]
    async fn a_change_is_announced_even_when_nobody_waits_for_it() {
        let store = Store::memory().unwrap();
        let mut events = store.events();
        let patch = SettingsPatch { workspace_name: Some("Acme".into()), ..Default::default() };
        {
            let mut gone = pin!(store.patch_settings(patch));
            let _ = gone.as_mut().poll(&mut Context::from_waker(Waker::noop()));
        }
        while store.config().await.unwrap().settings.workspace_name != "Acme" {}
        assert_eq!(events.try_recv().unwrap(), Event::Settings);
    }

    #[tokio::test]
    async fn a_refused_patch_changes_nothing() {
        let store = Store::memory().unwrap();
        let mut events = store.events();
        let refused = [
            (SettingsPatch { debate_rounds: Some(0), ..Default::default() }, "rounds_out_of_range"),
            (SettingsPatch { debate_rounds: Some(MAX_ROUNDS + 1), ..Default::default() }, "rounds_out_of_range"),
            (SettingsPatch { context: Some("é".repeat(8001)), ..Default::default() }, "context_too_long"),
            (SettingsPatch { synthesizer: Some(Some("ghost".into())), ..Default::default() }, "agent_not_found"),
            (SettingsPatch { workspace_name: Some(" ".into()), ..Default::default() }, "name_required"),
        ];
        for (mut patch, code) in refused {
            patch.locale = Some(Locale::Fr);
            assert_eq!(store.patch_settings(patch).await.unwrap_err().note.code, code);
        }
        assert_eq!(store.config().await.unwrap().settings.locale, Locale::En);
        assert!(events.try_recv().is_err());
        store.patch_settings(SettingsPatch { context: Some("é".repeat(8000)), ..Default::default() }).await.unwrap();
    }

    #[tokio::test]
    async fn mail_can_be_set_and_removed() {
        let store = Store::memory().unwrap();
        let mail = StoredMail {
            host: "smtp.acme.com".into(),
            port: 587,
            username: "agora".into(),
            from: "agora@acme.com".into(),
            password: Some("sealed".into()),
        };
        store.set_mail(Some(mail)).await.unwrap();
        assert_eq!(store.config().await.unwrap().mail.unwrap().password.as_deref(), Some("sealed"));
        store.set_mail(None).await.unwrap();
        assert!(store.config().await.unwrap().mail.is_none());
    }

    #[test]
    fn domains_are_normalised_and_checked() {
        let clean = clean_domains(&owned(&[" @Acme.COM", "acme.com", "live.acme.com", "home.lan"])).unwrap();
        assert_eq!(clean, ["acme.com", "live.acme.com", "home.lan"]);
        for bad in
            ["", "acme", "acme..com", "-acme.com", "acme.com.", "https://acme.com", "a b.com", "a@b.com", "10.0.0.1"]
        {
            assert_eq!(clean_domains(&owned(&[bad])).unwrap_err().note.code, "domain_invalid", "{bad}");
        }
        for public in ["gmail.com", "Outlook.com", "yahoo.fr", "hotmail.co.uk", "icloud.com"] {
            assert_eq!(clean_domains(&owned(&[public])).unwrap_err().note.code, "domain_public", "{public}");
        }
    }

    #[tokio::test]
    async fn sign_in_by_email_never_locks_the_owner_out() {
        let store = Store::memory().unwrap();
        let owner = store
            .create_user(NewUser {
                email: None,
                name: "Ada".into(),
                role: Role::Admin,
                status: UserStatus::Active,
                locale: None,
                owner: true,
                password_hash: None,
            })
            .await
            .unwrap();
        let domains = || owned(&["acme.com"]);
        let refused = store.set_sign_in(SignInMode::Email, domains(), JoinPolicy::Domain).await.unwrap_err();
        assert_eq!(refused.note.code, "email_required");

        let patch = UserPatch { email: Some("ada@acme.com".into()), ..Default::default() };
        store.patch_user(&owner, &owner.id, patch).await.unwrap();
        store.set_sign_in(SignInMode::Email, domains(), JoinPolicy::Domain).await.unwrap();
        let config = store.config().await.unwrap();
        assert_eq!((config.mode, config.join, config.domains), (SignInMode::Email, JoinPolicy::Domain, domains()));

        let refused = store.set_sign_in(SignInMode::Email, vec![], JoinPolicy::Domain).await.unwrap_err();
        assert_eq!(refused.note.code, "domain_required");
    }
}
