use agora_types::*;
use rusqlite::{Connection, OptionalExtension, Row, Transaction, params};

use crate::text::{clean_email, clean_name};
use crate::{Error, ErrorKind, Result, Store, new_id, now};

const SEEN_EVERY: Millis = 60_000;

/// What a link opens. There is one of each at a time: a new one kills the one before.
pub enum LinkTo {
    /// The account of an admin, once.
    Admin,
    /// An account for everyone who opens it.
    Team,
    /// A new password for this person, once.
    Password(String),
    /// The same, made from a terminal on the server, as `Admin` is. Whatever an admin made dies with their rights: this stays.
    PasswordFromTerminal(String),
}

/// What tells who calls: the digest of a secret that only this person has.
#[derive(Clone)]
pub enum Pass {
    Session(String),
    Key(String),
}

/// No secret comes here in clear: `password` is Argon2, every `digest` is SHA-256.
impl Store {
    /// The removed ones last.
    pub async fn people(&self) -> Result<Vec<Person>> {
        self.read(|tx| {
            let mut query =
                tx.prepare_cached("SELECT * FROM people ORDER BY removed_at IS NOT NULL, created_at, rowid")?;
            Ok(query.query_map([], read)?.collect::<rusqlite::Result<_>>()?)
        })
        .await
    }

    /// Whether nobody has an account yet.
    pub async fn is_empty(&self) -> Result<bool> {
        self.read(|tx| Ok(!tx.prepare_cached("SELECT 1 FROM people")?.exists([])?)).await
    }

    /// Someone who can come in, with the hash of their password.
    pub async fn credentials(&self, email: &str) -> Result<Option<(Person, String)>> {
        let email = email.trim().to_ascii_lowercase();
        self.read(move |tx| {
            let sql = "SELECT * FROM people WHERE email = ? AND removed_at IS NULL";
            Ok(tx.query_row(sql, [email], |r| Ok((read(r)?, r.get("password")?))).optional()?)
        })
        .await
    }

    /// Who comes in with this. Dates their visit, at most once a minute.
    pub async fn holder(&self, pass: &Pass) -> Result<Option<Person>> {
        let pass = pass.clone();
        self.write(move |tx, _| {
            let Some(mut person) = find_holder(tx, &pass)? else { return Ok(None) };
            if person.seen_at.is_none_or(|seen| now() - seen >= SEEN_EVERY) {
                person.seen_at = Some(now());
                tx.execute("UPDATE people SET seen_at = ? WHERE id = ?", params![person.seen_at, person.id])?;
            }
            Ok(Some(person))
        })
        .await
    }

    /// `stored`: the hash of the password that was just checked, or chosen. Refused when it is no longer the one, or when the
    /// person was removed: checking takes long enough for that.
    pub async fn open_session(&self, person_id: &str, stored: &str, digest: &str, expires_at: Millis) -> Result<()> {
        let (id, stored, digest) = (person_id.to_owned(), stored.to_owned(), digest.to_owned());
        self.write(move |tx, _| {
            tx.execute("DELETE FROM sessions WHERE expires_at <= ?", [now()])?;
            let sql = "INSERT INTO sessions (digest, person_id, expires_at)
                       SELECT ?, id, ? FROM people WHERE id = ? AND password = ? AND removed_at IS NULL";
            match tx.execute(sql, params![digest, expires_at, id, stored])? {
                0 => Err(Error::new(ErrorKind::Unauthorized, "wrong_credentials")),
                _ => Ok(()),
            }
        })
        .await
    }

    pub async fn close_session(&self, digest: &str) -> Result<()> {
        let digest = digest.to_owned();
        self.write(move |tx, events| {
            if tx.execute("DELETE FROM sessions WHERE digest = ?", [digest])? > 0 {
                events.push(Event::People); // The tabs that shared it stop listening.
            }
            Ok(())
        })
        .await
    }

    /// `person_not_found` for the password of someone who cannot come in.
    pub async fn create_link(&self, to: LinkTo, digest: &str, expires_at: Millis) -> Result<()> {
        let digest = digest.to_owned();
        self.write(move |tx, _| {
            let (person_id, admin) = match to {
                LinkTo::Admin => (None, true),
                LinkTo::Team => (None, false),
                LinkTo::Password(id) => (Some(need(tx, &id)?.id), false),
                LinkTo::PasswordFromTerminal(id) => (Some(need(tx, &id)?.id), true),
            };
            tx.execute("DELETE FROM links WHERE person_id IS ? AND admin = ?", params![person_id, admin])?;
            let sql = "INSERT INTO links (digest, person_id, admin, expires_at) VALUES (?, ?, ?, ?)";
            tx.execute(sql, params![digest, person_id, admin, expires_at])?;
            Ok(())
        })
        .await
    }

    /// Whose password a link changes, or nobody when it creates an account. `link_expired` once it is dead.
    pub async fn link(&self, digest: &str) -> Result<Option<Person>> {
        let digest = digest.to_owned();
        self.read(move |tx| find_link(tx, &digest)?.0.map(|id| need(tx, &id)).transpose()).await
    }

    /// Creates an account, or changes a password and closes what the one before opened: then the name and the email are not
    /// read.
    pub async fn use_link(&self, digest: &str, name: &str, email: &str, password: &str) -> Result<Person> {
        let (digest, password) = (digest.to_owned(), password.to_owned());
        let (name, email) = (name.to_owned(), email.to_owned());
        self.write(move |tx, events| {
            let (person_id, admin) = find_link(tx, &digest)?;
            if admin {
                tx.execute("DELETE FROM links WHERE digest = ?", [&digest])?;
            }
            let id = match person_id {
                Some(id) => {
                    change_password(tx, &id, &password, None)?;
                    id
                }
                None => join(tx, &clean_name(&name)?, &clean_email(&email)?, &password, admin)?,
            };
            events.push(Event::People);
            need(tx, &id)
        })
        .await
    }

    /// `None` leaves a field as it is. `password`: the hash of the one that was just checked, then that of the new one, which
    /// ends the key and every session but `keep`. `wrong_password` when somebody else changed it meanwhile.
    pub async fn change_me(
        &self,
        id: &str,
        name: Option<&str>,
        password: Option<(&str, &str)>,
        keep: Option<&str>,
    ) -> Result<Person> {
        let name = name.map(clean_name).transpose()?;
        let password = password.map(|(stored, next)| (stored.to_owned(), next.to_owned()));
        let keep = keep.map(str::to_owned);
        self.change_person(id, move |tx, id| {
            tx.execute("UPDATE people SET name = coalesce(?, name) WHERE id = ?", params![name, id])?;
            let Some((stored, next)) = password else { return Ok(()) };
            if !tx.prepare_cached("SELECT 1 FROM people WHERE id = ? AND password = ?")?.exists([id, &stored])? {
                return Err(Error::invalid("wrong_password"));
            }
            change_password(tx, id, &next, keep.as_deref())
        })
        .await
    }

    /// `last_admin` when nobody else is one.
    pub async fn set_admin(&self, id: &str, admin: bool) -> Result<Person> {
        self.change_person(id, move |tx, id| {
            if !admin {
                forget_links_of(tx, id)?;
            }
            tx.execute("UPDATE people SET admin = ? WHERE id = ?", params![admin, id])?;
            keep_an_admin(tx)
        })
        .await
    }

    /// Closes every way in at once. The link of the team goes too: anyone may have kept it. So does what this person wrote
    /// about themselves: someone else may come back with their address.
    pub async fn remove_person(&self, id: &str) -> Result<()> {
        let removed = self.change_person(id, |tx, id| {
            let sql = "UPDATE people SET removed_at = ?, admin = 0, key = NULL, about = '', locale = NULL WHERE id = ?";
            tx.execute(sql, params![now(), id])?;
            tx.execute("DELETE FROM sessions WHERE person_id = ?", [id])?;
            tx.execute("DELETE FROM links WHERE person_id = ? OR NOT admin", [id])?;
            keep_an_admin(tx)
        });
        removed.await.map(drop)
    }

    pub async fn has_key(&self, id: &str) -> Result<bool> {
        let id = id.to_owned();
        self.read(move |tx| Ok(tx.query_row("SELECT key IS NOT NULL FROM people WHERE id = ?", [id], |r| r.get(0))?))
            .await
    }

    /// Replaces the key before. `None` takes it away.
    pub async fn set_key(&self, id: &str, digest: Option<&str>) -> Result<()> {
        let (id, digest) = (id.to_owned(), digest.map(str::to_owned));
        self.write(move |tx, _| {
            need(tx, &id)?;
            tx.execute("UPDATE people SET key = ? WHERE id = ?", params![digest, id])?;
            Ok(())
        })
        .await
    }

    /// Changes someone who can come in, and announces it.
    async fn change_person<F>(&self, id: &str, f: F) -> Result<Person>
    where
        F: FnOnce(&Transaction<'_>, &str) -> Result<()> + Send + 'static,
    {
        let id = id.to_owned();
        self.write(move |tx, events| {
            need(tx, &id)?;
            f(tx, &id)?;
            events.push(Event::People);
            Ok(tx.query_row("SELECT * FROM people WHERE id = ?", [&id], read)?)
        })
        .await
    }
}

fn read(row: &Row<'_>) -> rusqlite::Result<Person> {
    Ok(Person {
        id: row.get("id")?,
        name: row.get("name")?,
        email: row.get("email")?,
        admin: row.get("admin")?,
        created_at: row.get("created_at")?,
        seen_at: row.get("seen_at")?,
        removed: row.get::<_, Option<Millis>>("removed_at")?.is_some(),
    })
}

fn find_holder(db: &Connection, pass: &Pass) -> Result<Option<Person>> {
    let found = match pass {
        Pass::Session(digest) => db
            .prepare_cached(
                "SELECT p.* FROM sessions s JOIN people p ON p.id = s.person_id
                 WHERE s.digest = ? AND s.expires_at > ? AND p.removed_at IS NULL",
            )?
            .query_row(params![digest, now()], read),
        Pass::Key(digest) => {
            db.prepare_cached("SELECT * FROM people WHERE key = ? AND removed_at IS NULL")?.query_row([digest], read)
        }
    };
    Ok(found.optional()?)
}

/// Whether whoever holds this may still write.
pub(crate) fn check_writer(db: &Connection, pass: &Pass, as_admin: bool) -> Result<()> {
    match find_holder(db, pass)? {
        None => Err(Error::new(ErrorKind::Unauthorized, "signed_out")),
        Some(person) if as_admin && !person.admin => Err(Error::forbidden("admins_only")),
        Some(_) => Ok(()),
    }
}

/// Someone who can come in.
fn need(db: &Connection, id: &str) -> Result<Person> {
    let sql = "SELECT * FROM people WHERE id = ? AND removed_at IS NULL";
    let person = db.prepare_cached(sql)?.query_row([id], read).optional()?;
    person.ok_or_else(|| Error::not_found("person_not_found"))
}

/// Whose password it changes, and whether it makes an admin.
fn find_link(db: &Connection, digest: &str) -> Result<(Option<String>, bool)> {
    let sql = "SELECT person_id, admin FROM links WHERE digest = ? AND expires_at > ?";
    let link = db.query_row(sql, params![digest, now()], |r| Ok((r.get(0)?, r.get(1)?))).optional()?;
    link.ok_or_else(|| Error::not_found("link_expired"))
}

/// Every link that an admin made, once this one may no longer be trusted: they could have kept that of another admin, and
/// come back as them. Nothing says who made which.
fn forget_links_of(db: &Connection, id: &str) -> Result<()> {
    db.execute("DELETE FROM links WHERE NOT admin AND EXISTS (SELECT 1 FROM people WHERE id = ? AND admin)", [id])?;
    Ok(())
}

/// Whoever stole an account loses everything at once: the sessions, the key, and the links that would let them in again.
fn change_password(db: &Connection, id: &str, password: &str, keep: Option<&str>) -> Result<()> {
    forget_links_of(db, id)?;
    db.execute("UPDATE people SET password = ?, key = NULL WHERE id = ?", [password, id])?;
    db.execute("DELETE FROM links WHERE person_id = ?", [id])?;
    db.execute("DELETE FROM sessions WHERE person_id = ? AND digest IS NOT ?", params![id, keep])?;
    Ok(())
}

/// A new person, or one who was removed: what they did before is still theirs.
fn join(db: &Connection, name: &str, email: &str, password: &str, admin: bool) -> Result<String> {
    let taken = "SELECT 1 FROM people WHERE email = ? AND removed_at IS NULL";
    if db.prepare_cached(taken)?.exists([email])? {
        return Err(Error::conflict("email_taken").with("email", email));
    }
    let sql = "INSERT INTO people (id, name, email, password, admin, created_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (email) DO UPDATE SET name = excluded.name, password = excluded.password, admin = excluded.admin, removed_at = NULL
      RETURNING id";
    Ok(db.query_row(sql, params![new_id(), name, email, password, admin, now()], |r| r.get(0))?)
}

fn keep_an_admin(db: &Connection) -> Result<()> {
    let left = db.prepare_cached("SELECT 1 FROM people WHERE admin AND removed_at IS NULL")?.exists([])?;
    if left { Ok(()) } else { Err(Error::conflict("last_admin")) }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::debates::tests::drain;

    const LATER: Millis = Millis::MAX;

    fn code<T>(result: Result<T>) -> String {
        result.err().expect("refused").note.code
    }

    pub(crate) async fn person(store: &Store, name: &str, to: LinkTo) -> Person {
        store.create_link(to, name, LATER).await.unwrap();
        store.use_link(name, name, &format!("{name}@example.com"), "hash").await.unwrap()
    }

    /// Ada manages, Bob does not.
    async fn team() -> (Store, Person, Person) {
        let store = Store::memory().unwrap();
        assert!(store.is_empty().await.unwrap());
        let ada = person(&store, "ada", LinkTo::Admin).await;
        let bob = person(&store, "bob", LinkTo::Team).await;
        assert!(ada.admin && !bob.admin && !store.is_empty().await.unwrap());
        (store, ada, bob)
    }

    fn session(digest: &str) -> Pass {
        Pass::Session(digest.into())
    }

    #[tokio::test]
    async fn the_link_of_an_admin_works_once_and_that_of_the_team_for_everyone() {
        let (store, _, bob) = team().await;
        assert_eq!(code(store.link("ada").await), "link_expired");
        assert_eq!(store.link("bob").await.unwrap(), None, "it creates an account");
        store.use_link("bob", "Eve", " Eve@Example.com ", "hash").await.unwrap();
        let emails: Vec<_> = store.people().await.unwrap().into_iter().map(|p| p.email).collect();
        assert_eq!(emails, ["ada@example.com", "bob@example.com", "eve@example.com"]);
        assert_eq!(code(store.use_link("bob", "Bob", "BOB@example.com", "stolen").await), "email_taken");
        assert_eq!(store.credentials(" BOB@example.com ").await.unwrap(), Some((bob, "hash".into())));

        store.create_link(LinkTo::Admin, "admin", LATER).await.unwrap();
        store.create_link(LinkTo::Team, "team", LATER).await.unwrap();
        assert_eq!(code(store.link("bob").await), "link_expired", "a new one kills the one before");
        assert_eq!(store.link("admin").await.unwrap(), None, "and leaves the others");
        // A refused use burns nothing.
        assert_eq!(code(store.use_link("admin", " ", "zoe@example.com", "hash").await), "name_required");
        assert_eq!(code(store.use_link("admin", "Zoe", "zoe", "hash").await), "email_invalid");
        let (a, b) = tokio::join!(
            store.use_link("admin", "Zoe", "zoe@example.com", "hash"),
            store.use_link("admin", "Max", "max@example.com", "hash")
        );
        assert_eq!(code(if a.is_ok() { b } else { a }), "link_expired");
        store.create_link(LinkTo::Team, "stale", now() - 1).await.unwrap();
        assert_eq!(code(store.use_link("stale", "Max", "max@example.com", "hash").await), "link_expired");
    }

    #[tokio::test]
    async fn a_new_password_closes_what_the_one_before_opened() {
        let (store, _, bob) = team().await;
        for digest in ["laptop", "phone"] {
            store.open_session(&bob.id, "hash", digest, LATER).await.unwrap();
        }
        store.create_link(LinkTo::Password(bob.id.clone()), "link", LATER).await.unwrap();
        assert_eq!(store.link("link").await.unwrap().unwrap().id, bob.id);
        store.set_key(&bob.id, Some("first")).await.unwrap();
        store.change_me(&bob.id, Some("bob"), None, None).await.unwrap();
        assert!(store.has_key(&bob.id).await.unwrap(), "a new name changes nothing else");
        store.change_me(&bob.id, None, Some(("hash", "second")), Some("laptop")).await.unwrap();
        // Two that were under way: a sign-in with the password before, and someone else who changes it too.
        assert_eq!(code(store.open_session(&bob.id, "hash", "late", LATER).await), "wrong_credentials");
        assert!(store.holder(&session("late")).await.unwrap().is_none());
        let stolen = store.change_me(&bob.id, Some("Mallory"), Some(("hash", "stolen")), None).await;
        assert_eq!(code(stolen), "wrong_password");
        assert_eq!(store.credentials("bob@example.com").await.unwrap().unwrap().1, "second");
        assert!(store.holder(&session("phone")).await.unwrap().is_none());
        assert_eq!(store.holder(&session("laptop")).await.unwrap().unwrap().id, bob.id);
        assert_eq!(code(store.link("link").await), "link_expired");
        assert!(store.holder(&Pass::Key("first".into())).await.unwrap().is_none());

        store.set_key(&bob.id, Some("second")).await.unwrap();
        store.create_link(LinkTo::Password(bob.id.clone()), "link", LATER).await.unwrap();
        let same = store.use_link("link", "Mallory", "mallory@example.com", "third").await.unwrap();
        assert_eq!((same.id, same.name, same.admin), (bob.id, "bob".into(), false));
        assert_eq!(store.credentials("bob@example.com").await.unwrap().unwrap().1, "third");
        assert!(store.holder(&session("laptop")).await.unwrap().is_none());
        assert!(store.holder(&Pass::Key("second".into())).await.unwrap().is_none());
        assert_eq!(code(store.use_link("link", "", "", "again").await), "link_expired");
    }

    #[tokio::test]
    async fn removing_someone_closes_every_way_in_and_keeps_their_name() {
        let (store, ada, bob) = team().await;
        store.set_admin(&bob.id, true).await.unwrap();
        store.open_session(&bob.id, "hash", "session", LATER).await.unwrap();
        store.set_key(&bob.id, Some("key")).await.unwrap();
        store.create_link(LinkTo::Password(bob.id.clone()), "password", LATER).await.unwrap();
        let key = Pass::Key("key".into());
        assert!(store.has_key(&bob.id).await.unwrap() && store.holder(&key).await.unwrap().is_some());

        let mut events = store.events();
        store.remove_person(&bob.id).await.unwrap();
        assert_eq!(drain(&mut events), [Event::People]);
        assert!(store.holder(&key).await.unwrap().is_none());
        assert!(store.holder(&session("session")).await.unwrap().is_none());
        assert!(store.credentials("bob@example.com").await.unwrap().is_none());
        for link in ["password", "bob"] {
            assert_eq!(code(store.link(link).await), "link_expired", "{link}");
        }
        assert_eq!(code(store.open_session(&bob.id, "hash", "late", LATER).await), "wrong_credentials");
        assert_eq!(code(store.create_link(LinkTo::Password(bob.id.clone()), "x", LATER).await), "person_not_found");
        for refused in [store.set_admin(&bob.id, true).await.map(drop), store.remove_person(&bob.id).await] {
            assert_eq!(code(refused), "person_not_found");
        }

        person(&store, "eve", LinkTo::Team).await;
        let listed: Vec<_> = store.people().await.unwrap().into_iter().map(|p| (p.name, p.removed)).collect();
        assert_eq!(listed, [("ada".into(), false), ("eve".into(), false), ("bob".into(), true)]);
        // Their address opens the same account again, without the rights it had.
        let back = person(&store, "bob", LinkTo::Team).await;
        assert_eq!((back.id.as_str(), back.admin, back.removed), (bob.id.as_str(), false, false));
        for pass in [session("session"), key] {
            assert!(store.holder(&pass).await.unwrap().is_none(), "what was closed stays closed");
        }
        // Whoever has a terminal on the server decides otherwise.
        store.remove_person(&bob.id).await.unwrap();
        assert!(person(&store, "bob", LinkTo::Admin).await.admin);
        assert!(!store.has_key(&ada.id).await.unwrap());
    }

    #[tokio::test]
    async fn a_link_made_from_a_terminal_outlives_the_admins_but_not_its_person() {
        let (store, ada, bob) = team().await;
        let from_terminal = async |id: &str, digest: &str| {
            store.create_link(LinkTo::PasswordFromTerminal(id.into()), digest, LATER).await.unwrap();
        };
        store.set_admin(&bob.id, true).await.unwrap();
        store.create_link(LinkTo::Admin, "admin", LATER).await.unwrap();
        from_terminal(&ada.id, "hers").await;
        from_terminal(&bob.id, "his").await;
        store.set_admin(&bob.id, false).await.unwrap();
        for link in ["admin", "hers", "his"] {
            store.link(link).await.unwrap();
        }
        store.remove_person(&bob.id).await.unwrap();
        assert_eq!(code(store.link("his").await), "link_expired");
        store.link("admin").await.unwrap();
        assert_eq!(store.use_link("hers", "", "", "hash").await.unwrap().id, ada.id);
        assert_eq!(code(store.link("hers").await), "link_expired", "it works once");
    }

    #[tokio::test]
    async fn whoever_loses_their_rights_leaves_nothing_behind() {
        let (store, ada, bob) = team().await;
        store.set_admin(&bob.id, true).await.unwrap();
        store.open_session(&bob.id, "hash", "session", LATER).await.unwrap();
        // Begun while Bob was an admin.
        let (as_admin, as_bob) =
            (store.written_by(session("session"), true), store.written_by(session("session"), false));
        let link = async |digest: &str| as_admin.create_link(LinkTo::Password(ada.id.clone()), digest, LATER).await;
        link("before").await.unwrap();
        as_bob.set_key(&bob.id, Some("before")).await.unwrap();

        store.set_admin(&bob.id, false).await.unwrap();
        assert_eq!(code(link("demoted").await), "admins_only");
        as_bob.set_key(&bob.id, Some("still")).await.unwrap();
        store.close_session("session").await.unwrap();
        assert_eq!(code(as_bob.set_key(&bob.id, Some("late")).await), "signed_out");
        assert!(store.holder(&Pass::Key("late".into())).await.unwrap().is_none());
        store.remove_person(&bob.id).await.unwrap();
        assert_eq!(code(link("removed").await), "signed_out");
        for digest in ["before", "demoted", "removed"] {
            assert_eq!(code(store.link(digest).await), "link_expired", "{digest}");
        }
    }

    #[tokio::test]
    async fn an_admin_always_remains() {
        let (store, ada, bob) = team().await;
        assert_eq!(code(store.remove_person(&ada.id).await), "last_admin");
        store.set_admin(&bob.id, true).await.unwrap();
        // Each one takes the other away at the same time.
        let (first, second) = tokio::join!(store.set_admin(&bob.id, false), store.remove_person(&ada.id));
        assert_eq!(code(if first.is_ok() { second } else { first.map(drop) }), "last_admin");
        assert_eq!(store.people().await.unwrap().iter().filter(|p| p.admin).count(), 1);
    }

    #[tokio::test]
    async fn a_session_ends_and_a_key_replaces_the_one_before() {
        let (store, ada, _) = team().await;
        store.open_session(&ada.id, "hash", "old", now() - 1).await.unwrap();
        assert!(store.holder(&session("old")).await.unwrap().is_none());
        store.open_session(&ada.id, "hash", "here", LATER).await.unwrap();
        let seen = store.holder(&session("here")).await.unwrap().unwrap().seen_at;
        assert!(seen.is_some());
        assert_eq!(store.holder(&session("here")).await.unwrap().unwrap().seen_at, seen, "written once a minute");
        store.close_session("here").await.unwrap();
        assert!(store.holder(&session("here")).await.unwrap().is_none());

        store.set_key(&ada.id, Some("first")).await.unwrap();
        store.set_key(&ada.id, Some("second")).await.unwrap();
        assert!(store.holder(&Pass::Key("first".into())).await.unwrap().is_none());
        // One is not taken for the other.
        assert!(store.holder(&session("second")).await.unwrap().is_none());
        assert!(store.holder(&Pass::Key("second".into())).await.unwrap().is_some());
        store.set_key(&ada.id, None).await.unwrap();
        assert!(store.holder(&Pass::Key("second".into())).await.unwrap().is_none());
    }
}
