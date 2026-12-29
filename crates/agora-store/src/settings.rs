use agora_types::*;
use rusqlite::{Transaction, params};

use crate::text::limited;
use crate::{Error, Result, Store};

const MAX_ABOUT: usize = 8000;

impl Store {
    pub async fn settings(&self) -> Result<Settings> {
        self.read(settings).await
    }

    pub async fn change_settings(&self, patch: SettingsPatch) -> Result<Settings> {
        if patch.rounds.is_some_and(|rounds| !(MIN_ROUNDS..=MAX_ROUNDS).contains(&rounds)) {
            return Err(Error::invalid("rounds_out_of_range").with("min", MIN_ROUNDS).with("max", MAX_ROUNDS));
        }
        let about = patch.about.map(|about| limited(&about, MAX_ABOUT, "about_too_long")).transpose()?;
        self.write(move |tx, events| {
            tx.execute(
                "UPDATE settings SET locale = coalesce(?, locale), rounds = coalesce(?, rounds), about = coalesce(?, about)",
                params![patch.locale.map(Locale::as_str), patch.rounds, about],
            )?;
            events.push(Event::Settings);
            settings(tx)
        })
        .await
    }
}

fn settings(tx: &Transaction<'_>) -> Result<Settings> {
    Ok(tx.query_row("SELECT * FROM settings", [], |r| {
        let locale: Option<String> = r.get("locale")?;
        Ok(Settings {
            locale: locale.and_then(|locale| locale.parse().ok()),
            rounds: r.get("rounds")?,
            about: r.get("about")?,
        })
    })?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_patch_changes_only_what_it_names() {
        let store = Store::memory().unwrap();
        let first = store.settings().await.unwrap();
        assert_eq!(first, Settings { locale: None, rounds: 3, about: String::new() });

        let mut events = store.events();
        let about = SettingsPatch { about: Some("I ship alone.".into()), ..Default::default() };
        store.change_settings(about).await.unwrap();
        assert_eq!(events.try_recv().unwrap(), Event::Settings);
        let after =
            store.change_settings(SettingsPatch { locale: Some(Locale::Fr), ..Default::default() }).await.unwrap();
        assert_eq!(after, Settings { locale: Some(Locale::Fr), rounds: 3, about: "I ship alone.".into() });
    }

    #[tokio::test]
    async fn a_refused_patch_changes_nothing() {
        let store = Store::memory().unwrap();
        let refused = [
            (SettingsPatch { rounds: Some(1), ..Default::default() }, "rounds_out_of_range"),
            (SettingsPatch { rounds: Some(6), ..Default::default() }, "rounds_out_of_range"),
            (SettingsPatch { about: Some("é".repeat(8001)), ..Default::default() }, "about_too_long"),
        ];
        for (mut patch, code) in refused {
            patch.locale = Some(Locale::Fr);
            assert_eq!(store.change_settings(patch).await.unwrap_err().note.code, code);
        }
        assert_eq!(store.settings().await.unwrap().locale, None);
        store.change_settings(SettingsPatch { about: Some("é".repeat(8000)), ..Default::default() }).await.unwrap();
    }
}
