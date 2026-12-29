use agora_types::*;
use rusqlite::{Row, Transaction, params};

use crate::text::limited;
use crate::{Error, Result, Store};

const MAX_ABOUT: usize = 8000;

impl Store {
    /// As this person sees them: `None` where nobody signs in.
    pub async fn settings(&self, person: Option<&str>) -> Result<Settings> {
        let person = person.map(str::to_owned);
        self.read(move |tx| settings(tx, person.as_deref())).await
    }

    pub async fn change_settings(&self, person: Option<&str>, patch: SettingsPatch) -> Result<Settings> {
        if patch.rounds.is_some_and(|rounds| !(MIN_ROUNDS..=MAX_ROUNDS).contains(&rounds)) {
            return Err(Error::invalid("rounds_out_of_range").with("min", MIN_ROUNDS).with("max", MAX_ROUNDS));
        }
        let about = patch.about.map(|about| limited(&about, MAX_ABOUT, "about_too_long")).transpose()?;
        let person = person.map(str::to_owned);
        self.write(move |tx, events| {
            tx.execute("UPDATE settings SET rounds = coalesce(?, rounds)", [patch.rounds])?;
            let (locale, person) = (patch.locale.map(Locale::as_str), person.as_deref());
            let own = "SET locale = coalesce(?, locale), about = coalesce(?, about)";
            match person {
                Some(id) => tx.execute(&format!("UPDATE people {own} WHERE id = ?"), params![locale, about, id])?,
                None => tx.execute(&format!("UPDATE settings {own}"), params![locale, about])?,
            };
            events.push(Event::Settings);
            settings(tx, person)
        })
        .await
    }
}

fn settings(tx: &Transaction<'_>, person: Option<&str>) -> Result<Settings> {
    let own = "SELECT p.locale, p.about, s.rounds FROM people p, settings s WHERE p.id = ?";
    Ok(match person {
        Some(id) => tx.query_row(own, [id], read)?,
        None => tx.query_row("SELECT * FROM settings", [], read)?,
    })
}

fn read(row: &Row<'_>) -> rusqlite::Result<Settings> {
    let locale: Option<String> = row.get("locale")?;
    Ok(Settings {
        locale: locale.and_then(|locale| locale.parse().ok()),
        rounds: row.get("rounds")?,
        about: row.get("about")?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::LinkTo;
    use crate::people::tests::person;

    #[tokio::test]
    async fn a_patch_changes_only_what_it_names() {
        let store = Store::memory().unwrap();
        let first = store.settings(None).await.unwrap();
        assert_eq!(first, Settings { locale: None, rounds: 3, about: String::new() });

        let mut events = store.events();
        let about = SettingsPatch { about: Some("I ship alone.".into()), ..Default::default() };
        store.change_settings(None, about).await.unwrap();
        assert_eq!(events.try_recv().unwrap(), Event::Settings);
        let after = store
            .change_settings(None, SettingsPatch { locale: Some(Locale::Fr), ..Default::default() })
            .await
            .unwrap();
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
            assert_eq!(store.change_settings(None, patch).await.unwrap_err().note.code, code);
        }
        assert_eq!(store.settings(None).await.unwrap().locale, None);
        store
            .change_settings(None, SettingsPatch { about: Some("é".repeat(8000)), ..Default::default() })
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn what_someone_writes_about_themselves_is_theirs_and_rounds_are_shared() {
        let store = Store::memory().unwrap();
        let ada = person(&store, "ada", LinkTo::Admin).await.id;
        let bob = person(&store, "bob", LinkTo::Team).await.id;
        let patch = SettingsPatch { locale: Some(Locale::Fr), rounds: Some(5), about: Some("I ship alone.".into()) };
        let hers = store.change_settings(Some(&ada), patch).await.unwrap();
        assert_eq!(hers, Settings { locale: Some(Locale::Fr), rounds: 5, about: "I ship alone.".into() });
        assert_eq!(store.settings(Some(&ada)).await.unwrap(), hers);
        let theirs = Settings { locale: None, rounds: 5, about: String::new() };
        assert_eq!(store.settings(Some(&bob)).await.unwrap(), theirs);
        assert_eq!(store.settings(None).await.unwrap(), theirs);
    }
}
