use std::collections::HashMap;

use agora_types::*;
use rusqlite::{OptionalExtension, Row, Transaction, params};

use crate::avatars::address;
use crate::settings::is_host_name;
use crate::text::limited;
use crate::{Error, Result, Store, new_id, now, row};

const MAX_NAME: usize = 80;
/// Outside tools one person may connect.
const MAX_TOKENS: u32 = 20;
/// Wrong tries before a sign-in code is dead.
const MAX_TRIES: u32 = 5;
const SEEN_EVERY: Millis = 60_000;
pub(crate) const COLORS: [&str; 9] = ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"];

pub struct NewUser {
    pub email: Option<String>,
    pub name: String,
    pub role: Role,
    pub status: UserStatus,
    pub locale: Option<Locale>,
    pub owner: bool,
    pub password_hash: Option<String>,
}

#[derive(Default)]
pub struct UserPatch {
    pub email: Option<String>,
    pub name: Option<String>,
    pub color: Option<String>,
    pub locale: Option<Option<Locale>>,
    pub role: Option<Role>,
    pub status: Option<UserStatus>,
    pub password_hash: Option<String>,
}

pub struct Credentials {
    pub user: User,
    pub password_hash: Option<String>,
}

// No secret is stored in clear: `password_hash` is Argon2, the other `*_hash` the SHA-256 of a session, a link, a key or
// a code.
impl Store {
    pub async fn users(&self) -> Result<Vec<User>> {
        self.read(|tx| {
            let mut query = tx.prepare_cached("SELECT * FROM users ORDER BY created_at, rowid")?;
            let users = query.query_map([], read_user)?.collect::<rusqlite::Result<_>>()?;
            Ok(users)
        })
        .await
    }

    pub async fn user(&self, id: &str) -> Result<Option<User>> {
        let id = id.to_owned();
        self.read(move |tx| find_user(tx, &id)).await
    }

    pub async fn owner(&self) -> Result<Option<User>> {
        self.read(|tx| Ok(tx.query_row("SELECT * FROM users WHERE owner = 1", [], read_user).optional()?)).await
    }

    pub async fn credentials(&self, email: &str) -> Result<Option<Credentials>> {
        let email = email.trim().to_owned();
        self.read(move |tx| {
            let found = tx.query_row("SELECT * FROM users WHERE email = ?1", [email], |r| {
                Ok(Credentials { user: read_user(r)?, password_hash: r.get("password_hash")? })
            });
            Ok(found.optional()?)
        })
        .await
    }

    pub async fn password_hash(&self, user_id: &str) -> Result<Option<String>> {
        let id = user_id.to_owned();
        self.read(move |tx| {
            let hash = tx.query_row("SELECT password_hash FROM users WHERE id = ?1", [id], |r| r.get(0));
            Ok(hash.optional()?.flatten())
        })
        .await
    }

    /// `email_taken` when the address already has an account. Creating a second owner fails with `already_set_up`.
    /// The owner is always an active admin.
    pub async fn create_user(&self, user: NewUser) -> Result<User> {
        let name = clean_name(&user.name)?;
        let email = user.email.as_deref().map(clean_email).transpose()?;
        let (role, status) = if user.owner { (Role::Admin, UserStatus::Active) } else { (user.role, user.status) };
        self.write(move |tx, events| {
            if user.owner && tx.query_row("SELECT EXISTS (SELECT 1 FROM users WHERE owner = 1)", [], |r| r.get(0))? {
                return Err(Error::conflict("already_set_up"));
            }
            let id = new_id();
            if let Some(email) = &email {
                check_email_free(tx, email, &id)?;
            }
            tx.execute(
                "INSERT INTO users (id, email, name, role, status, color, locale, password_hash, owner, created_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                params![
                    id,
                    email,
                    name,
                    role.as_str(),
                    status.as_str(),
                    color_of(email.as_deref().unwrap_or(&name)),
                    user.locale.map(Locale::as_str),
                    user.password_hash,
                    user.owner,
                    now(),
                ],
            )?;
            events.push(Event::Users);
            need_user(tx, &id)
        })
        .await
    }

    /// `by` is who asks: nobody else edits the owner, nobody gives up their own admin role, and an admin remains.
    /// Disabling an account signs it out and burns its invitation.
    pub async fn patch_user(&self, by: &User, id: &str, patch: UserPatch) -> Result<User> {
        let (by, id) = (by.id.clone(), id.to_owned());
        self.write(move |tx, events| {
            let before = need_user(tx, &id)?;
            let status = next_status(&before, &by, &patch)?;
            let demoted = before.role == Role::Admin
                && before.status == UserStatus::Active
                && (patch.role == Some(Role::Member) || status != UserStatus::Active);
            write_user(tx, &before, patch, status)?;
            if demoted && !has_admin(tx)? {
                return Err(Error::conflict("last_admin"));
            }
            events.push(Event::Users);
            need_user(tx, &id)
        })
        .await
    }

    /// Only for accounts that never signed in.
    pub async fn delete_invited_user(&self, id: &str) -> Result<()> {
        let id = id.to_owned();
        self.write(move |tx, events| {
            if need_user(tx, &id)?.status != UserStatus::Invited {
                return Err(Error::conflict("user_not_invited"));
            }
            tx.execute("DELETE FROM users WHERE id = ?1", [id])?;
            events.push(Event::Users);
            Ok(())
        })
        .await
    }

    /// `account_disabled` unless the account is active at this very moment: checking a password takes long enough
    /// for an admin to disable it.
    pub async fn create_session(&self, user_id: &str, token_hash: &str, expires_at: Millis) -> Result<()> {
        let (id, hash) = (user_id.to_owned(), token_hash.to_owned());
        self.write(move |tx, _| {
            tx.execute("DELETE FROM sessions WHERE expires_at <= ?1", [now()])?;
            let opened = tx.execute(
                "INSERT INTO sessions (token_hash, user_id, created_at, expires_at)
                 SELECT ?1, id, ?2, ?3 FROM users WHERE id = ?4 AND status = 'active'",
                (hash, now(), expires_at, id),
            )?;
            if opened == 0 { Err(Error::forbidden("account_disabled")) } else { Ok(()) }
        })
        .await
    }

    /// When this session was opened.
    pub async fn session_opened_at(&self, token_hash: &str) -> Result<Option<Millis>> {
        let hash = token_hash.to_owned();
        self.read(move |tx| {
            let at = tx.query_row("SELECT created_at FROM sessions WHERE token_hash = ?1", [hash], |r| r.get(0));
            Ok(at.optional()?)
        })
        .await
    }

    /// Active user behind a live session. Refreshes `last_seen_at` at most once a minute.
    pub async fn session_user(&self, token_hash: &str) -> Result<Option<User>> {
        let hash = token_hash.to_owned();
        self.write(move |tx, _| {
            let now = now();
            let mut query = tx.prepare_cached(
                "SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
                 WHERE s.token_hash = ?1 AND s.expires_at > ?2 AND u.status = 'active'",
            )?;
            let Some(mut user) = query.query_row((hash, now), read_user).optional()? else { return Ok(None) };
            if user.last_seen_at.is_none_or(|seen| now - seen > SEEN_EVERY) {
                tx.execute("UPDATE users SET last_seen_at = ?1 WHERE id = ?2", (now, &user.id))?;
                user.last_seen_at = Some(now);
            }
            Ok(Some(user))
        })
        .await
    }

    pub async fn delete_session(&self, token_hash: &str) -> Result<()> {
        let hash = token_hash.to_owned();
        self.write(move |tx, events| {
            tx.execute("DELETE FROM sessions WHERE token_hash = ?1", [hash])?;
            events.push(Event::Users); // The tabs that shared it stop listening.
            Ok(())
        })
        .await
    }

    /// Signs the user out everywhere, except from the session `keep`.
    pub async fn revoke_sessions(&self, user_id: &str, keep: Option<&str>) -> Result<()> {
        let (id, keep) = (user_id.to_owned(), keep.map(str::to_owned));
        self.write(move |tx, events| {
            tx.execute("DELETE FROM sessions WHERE user_id = ?1 AND token_hash IS NOT ?2", (id, keep))?;
            events.push(Event::Users);
            Ok(())
        })
        .await
    }

    /// Single-use link to choose a password. Replaces the previous one. Whoever holds it owns the account, so
    /// callers never hand out the owner's to someone else.
    pub async fn create_invite(&self, user_id: &str, token_hash: &str, expires_at: Millis) -> Result<()> {
        let (id, hash) = (user_id.to_owned(), token_hash.to_owned());
        self.write(move |tx, _| {
            if need_user(tx, &id)?.status == UserStatus::Disabled {
                return Err(Error::conflict("user_disabled"));
            }
            tx.execute(
                "INSERT INTO invites (token_hash, user_id, expires_at) VALUES (?1, ?2, ?3)
                 ON CONFLICT (user_id) DO UPDATE SET token_hash = excluded.token_hash, expires_at = excluded.expires_at",
                (hash, id, expires_at),
            )?;
            Ok(())
        })
        .await
    }

    pub async fn invited_user(&self, token_hash: &str) -> Result<Option<User>> {
        let hash = token_hash.to_owned();
        self.read(move |tx| {
            let found = tx.query_row(
                "SELECT u.* FROM invites i JOIN users u ON u.id = i.user_id WHERE i.token_hash = ?1 AND i.expires_at > ?2",
                (hash, now()),
                read_user,
            );
            Ok(found.optional()?)
        })
        .await
    }

    /// Activates the account and burns the link, atomically. `invite_expired` when it is gone.
    /// Sessions opened with the previous password are closed.
    /// `locale` is kept when the account has none.
    pub async fn accept_invite(
        &self,
        token_hash: &str,
        name: Option<String>,
        password_hash: &str,
        locale: Option<Locale>,
    ) -> Result<User> {
        let name = name.as_deref().map(clean_name).transpose()?;
        let (hash, password) = (token_hash.to_owned(), password_hash.to_owned());
        self.write(move |tx, events| {
            let burnt = tx.query_row(
                "DELETE FROM invites WHERE token_hash = ?1 AND expires_at > ?2 RETURNING user_id",
                (hash, now()),
                |r| r.get::<_, String>(0),
            );
            let id = burnt.optional()?.ok_or_else(|| Error::not_found("invite_expired"))?;
            tx.execute(
                "UPDATE users SET name = coalesce(?1, name), password_hash = ?2, status = 'active',
                   locale = coalesce(locale, ?3) WHERE id = ?4",
                (name, password, locale.map(Locale::as_str), &id),
            )?;
            tx.execute("DELETE FROM sessions WHERE user_id = ?1", [&id])?;
            events.push(Event::Users);
            need_user(tx, &id)
        })
        .await
    }

    /// Sign-in code sent by email. Replaces the previous one for this address.
    pub async fn save_code(&self, email: &str, code_hash: &str, expires_at: Millis) -> Result<()> {
        let (email, hash) = (clean_email(email)?, code_hash.to_owned());
        self.write(move |tx, _| {
            tx.execute("DELETE FROM codes WHERE expires_at <= ?1", [now()])?;
            tx.execute(
                "REPLACE INTO codes (email, code_hash, tries, expires_at) VALUES (?1, ?2, 0, ?3)",
                (email, hash, expires_at),
            )?;
            Ok(())
        })
        .await
    }

    /// Burns the code when it matches. After five wrong tries the code is dead.
    pub async fn take_code(&self, email: &str, code_hash: &str) -> Result<bool> {
        let (email, hash) = (email.trim().to_owned(), code_hash.to_owned());
        self.write(move |tx, _| {
            let taken = tx.execute(
                "DELETE FROM codes WHERE email = ?1 AND code_hash = ?2 AND tries < ?3 AND expires_at > ?4",
                (&email, hash, MAX_TRIES, now()),
            )? == 1;
            if !taken {
                tx.execute("UPDATE codes SET tries = tries + 1 WHERE email = ?1", [email])?;
            }
            Ok(taken)
        })
        .await
    }

    pub async fn tokens(&self, user_id: &str) -> Result<Vec<ApiToken>> {
        let id = user_id.to_owned();
        self.read(move |tx| {
            let mut query =
                tx.prepare("SELECT * FROM tokens WHERE user_id = ?1 ORDER BY created_at DESC, rowid DESC")?;
            let tokens = query.query_map([id], |r| {
                Ok(ApiToken {
                    id: r.get("id")?,
                    name: r.get("name")?,
                    created_at: r.get("created_at")?,
                    last_used_at: r.get("last_used_at")?,
                })
            })?;
            Ok(tokens.collect::<rusqlite::Result<_>>()?)
        })
        .await
    }

    pub async fn create_token(&self, user_id: &str, name: &str, token_hash: &str) -> Result<ApiToken> {
        let (user_id, hash) = (user_id.to_owned(), token_hash.to_owned());
        let token = ApiToken { id: new_id(), name: clean_name(name)?, created_at: now(), last_used_at: None };
        self.write(move |tx, _| {
            let count: u32 =
                tx.query_row("SELECT count(*) FROM tokens WHERE user_id = ?1", [&user_id], |r| r.get(0))?;
            if count >= MAX_TOKENS {
                return Err(Error::conflict("too_many_tokens").with("max", MAX_TOKENS));
            }
            tx.execute(
                "INSERT INTO tokens (id, token_hash, user_id, name, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
                (&token.id, hash, user_id, &token.name, token.created_at),
            )?;
            Ok(token)
        })
        .await
    }

    pub async fn delete_token(&self, user_id: &str, id: &str) -> Result<()> {
        let (user_id, id) = (user_id.to_owned(), id.to_owned());
        self.write(move |tx, _| {
            match tx.execute("DELETE FROM tokens WHERE id = ?1 AND user_id = ?2", (id, user_id))? {
                0 => Err(Error::not_found("token_not_found")),
                _ => Ok(()),
            }
        })
        .await
    }

    /// Active user behind an API token.
    pub async fn token_user(&self, token_hash: &str) -> Result<Option<User>> {
        let hash = token_hash.to_owned();
        self.write(move |tx, _| {
            let user = tx
                .query_row(
                    "SELECT u.* FROM tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = ?1 AND u.status = 'active'",
                    [&hash],
                    read_user,
                )
                .optional()?;
            if user.is_some() {
                tx.execute("UPDATE tokens SET last_used_at = ?1 WHERE token_hash = ?2", (now(), hash))?;
            }
            Ok(user)
        })
        .await
    }

    /// Names of every user and agent, deleted ones included, by id.
    pub async fn names(&self) -> Result<HashMap<String, String>> {
        self.read(names).await
    }
}

pub(crate) fn names(tx: &Transaction<'_>) -> Result<HashMap<String, String>> {
    let mut query = tx.prepare_cached("SELECT id, name FROM users UNION ALL SELECT id, name FROM agents")?;
    Ok(query.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?)
}

fn read_user(row: &Row<'_>) -> rusqlite::Result<User> {
    let id: String = row.get("id")?;
    let locale: Option<String> = row.get("locale")?;
    let version: Option<String> = row.get("avatar")?;
    Ok(User {
        avatar: version.map(|version| address(&id, &version)),
        id,
        email: row.get("email")?,
        name: row.get("name")?,
        role: row::text(row, "role")?,
        status: row::text(row, "status")?,
        color: row.get("color")?,
        locale: locale.map(|_| row::text(row, "locale")).transpose()?,
        owner: row.get("owner")?,
        has_password: row.get::<_, Option<String>>("password_hash")?.is_some(),
        created_at: row.get("created_at")?,
        last_seen_at: row.get("last_seen_at")?,
    })
}

fn find_user(tx: &Transaction<'_>, id: &str) -> Result<Option<User>> {
    Ok(tx.prepare_cached("SELECT * FROM users WHERE id = ?1")?.query_row([id], read_user).optional()?)
}

pub(crate) fn need_user(tx: &Transaction<'_>, id: &str) -> Result<User> {
    find_user(tx, id)?.ok_or_else(|| Error::not_found("user_not_found"))
}

fn has_admin(tx: &Transaction<'_>) -> Result<bool> {
    let any = "SELECT EXISTS (SELECT 1 FROM users WHERE role = 'admin' AND status = 'active')";
    Ok(tx.query_row(any, [], |r| r.get(0))?)
}

fn check_email_free(tx: &Transaction<'_>, email: &str, user_id: &str) -> Result<()> {
    let taken = "SELECT EXISTS (SELECT 1 FROM users WHERE email = ?1 AND id <> ?2)";
    if tx.query_row(taken, (email, user_id), |r| r.get(0))? {
        return Err(Error::conflict("email_taken").with("email", email));
    }
    Ok(())
}

/// Who may change whom, and the status that results.
fn next_status(target: &User, by: &str, patch: &UserPatch) -> Result<UserStatus> {
    let own = target.id == by;
    if target.owner && !own {
        return Err(Error::forbidden("owner_protected"));
    }
    let loses_rights = (patch.role == Some(Role::Member) && target.role == Role::Admin)
        || patch.status.is_some_and(|s| s != UserStatus::Active);
    if own && loses_rights {
        return Err(Error::forbidden("own_rights"));
    }
    match patch.status {
        // The account was disabled while its owner was typing a sign-in code.
        Some(UserStatus::Active) if own && target.status == UserStatus::Disabled => {
            Err(Error::forbidden("account_disabled"))
        }
        // An admin cannot vouch for someone who never came in: they still have to use their invitation.
        Some(UserStatus::Active) if !own && !target.has_password && target.last_seen_at.is_none() => {
            Ok(UserStatus::Invited)
        }
        Some(UserStatus::Invited) if target.status != UserStatus::Invited => Err(Error::invalid("invalid_body")),
        status => Ok(status.unwrap_or(target.status)),
    }
}

fn write_user(tx: &Transaction<'_>, before: &User, patch: UserPatch, status: UserStatus) -> Result<()> {
    let id = &before.id;
    let name = patch.name.as_deref().map(clean_name).transpose()?;
    let email = patch.email.as_deref().map(clean_email).transpose()?;
    if let Some(email) = &email {
        check_email_free(tx, email, id)?;
    }
    if patch.color.as_deref().is_some_and(|c| !COLORS.contains(&c)) {
        return Err(Error::invalid("color_unknown"));
    }
    // An invitation is a way to set the password: a new password or a disabled account makes it void.
    if patch.password_hash.is_some() || status == UserStatus::Disabled {
        tx.execute("DELETE FROM invites WHERE user_id = ?1", [id])?;
    }
    if status == UserStatus::Disabled {
        tx.execute("DELETE FROM sessions WHERE user_id = ?1", [id])?;
    }
    tx.execute(
        "UPDATE users SET email = coalesce(?1, email), name = coalesce(?2, name), color = coalesce(?3, color), locale = ?4,
           role = ?5, status = ?6, password_hash = coalesce(?7, password_hash) WHERE id = ?8",
        params![
            email,
            name,
            patch.color,
            patch.locale.unwrap_or(before.locale).map(Locale::as_str),
            patch.role.unwrap_or(before.role).as_str(),
            status.as_str(),
            patch.password_hash,
            id,
        ],
    )?;
    Ok(())
}

/// A name for a person, an agent, a provider or the workspace.
pub(crate) fn clean_name(raw: &str) -> Result<String> {
    let name = raw.trim();
    if name.is_empty() {
        return Err(Error::invalid("name_required"));
    }
    limited(name, MAX_NAME, "name_too_long")
}

/// Lower case, and plausible: the message sent to the address is the real check.
fn clean_email(raw: &str) -> Result<String> {
    let email = raw.trim().to_ascii_lowercase();
    let local = |l: &str| {
        (1..=64).contains(&l.len())
            && l.bytes().all(|b| b.is_ascii_alphanumeric() || b".!#$%&'*+/=?^_`{|}~-".contains(&b))
            && !l.split('.').any(str::is_empty)
    };
    match email.split_once('@') {
        Some((name, host)) if local(name) && is_host_name(host) => Ok(email),
        _ => Err(Error::invalid("email_invalid")),
    }
}

/// The same person keeps the same color from one instance to another.
fn color_of(seed: &str) -> &'static str {
    let hash = seed.bytes().fold(0_usize, |h, b| h.wrapping_mul(31).wrapping_add(usize::from(b)));
    COLORS[hash % COLORS.len()]
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ErrorKind;

    const LATER: Millis = Millis::MAX;

    fn person(email: &str) -> NewUser {
        NewUser {
            email: Some(email.into()),
            name: "Someone".into(),
            role: Role::Member,
            status: UserStatus::Active,
            locale: None,
            owner: false,
            password_hash: None,
        }
    }

    async fn team() -> (Store, User, User) {
        let store = Store::memory().unwrap();
        let owner = store.create_user(NewUser { owner: true, ..person("ada@acme.com") }).await.unwrap();
        let admin = store.create_user(NewUser { role: Role::Admin, ..person("bob@acme.com") }).await.unwrap();
        (store, owner, admin)
    }

    fn role(role: Role) -> UserPatch {
        UserPatch { role: Some(role), ..Default::default() }
    }

    fn status(status: UserStatus) -> UserPatch {
        UserPatch { status: Some(status), ..Default::default() }
    }

    fn code<T>(result: Result<T>) -> String {
        result.err().expect("refused").note.code
    }

    #[test]
    fn addresses_are_lower_cased_and_sane() {
        assert_eq!(clean_email("  Ada.L+x@ACME.com ").unwrap(), "ada.l+x@acme.com");
        for bad in [
            "",
            "ada",
            "@acme.com",
            "a@acme",
            "a@b@acme.com",
            "a b@acme.com",
            "a..b@acme.com",
            "<a>@acme.com",
            "é@acme.com",
        ] {
            assert_eq!(clean_email(bad).unwrap_err().note.code, "email_invalid", "{bad}");
        }
    }

    #[test]
    fn names_are_trimmed_and_counted_in_characters() {
        assert_eq!(clean_name(&format!(" {} ", "é".repeat(80))).unwrap(), "é".repeat(80));
        assert_eq!(code(clean_name(&"é".repeat(81))), "name_too_long");
        assert_eq!(code(clean_name(" \n")), "name_required");
    }

    #[tokio::test]
    async fn two_simultaneous_invites_make_one_account() {
        let (store, ..) = team().await;
        let (a, b) = tokio::join!(store.create_user(person("eve@acme.com")), store.create_user(person("EVE@acme.com")));
        let refused = if a.is_ok() { b } else { a }.unwrap_err();
        assert_eq!((refused.kind, refused.note.code.as_str()), (ErrorKind::Conflict, "email_taken"));
        assert_eq!(store.users().await.unwrap().len(), 3);
    }

    #[tokio::test]
    async fn an_instance_is_claimed_once_by_an_active_admin() {
        let store = Store::memory().unwrap();
        let claim = |email| store.create_user(NewUser { owner: true, ..person(email) });
        let (a, b) = tokio::join!(claim("ada@acme.com"), claim("eve@acme.com"));
        assert_eq!(code(if a.is_ok() { b } else { a }), "already_set_up");
        let owner = store.owner().await.unwrap().unwrap();
        assert_eq!((owner.role, owner.status), (Role::Admin, UserStatus::Active));
    }

    #[tokio::test]
    async fn only_the_owner_edits_the_owner() {
        let (store, owner, admin) = team().await;
        let rename = || UserPatch { name: Some("Ada".into()), ..Default::default() };
        assert_eq!(code(store.patch_user(&admin, &owner.id, rename()).await), "owner_protected");
        assert_eq!(store.patch_user(&owner, &owner.id, rename()).await.unwrap().name, "Ada");
        assert_eq!(code(store.patch_user(&owner, &owner.id, role(Role::Member)).await), "own_rights");
        assert_eq!(code(store.patch_user(&owner, &owner.id, status(UserStatus::Disabled)).await), "own_rights");
    }

    #[tokio::test]
    async fn an_admin_always_remains() {
        let store = Store::memory().unwrap();
        let admin = |email| store.create_user(NewUser { role: Role::Admin, ..person(email) });
        let (a, b) = (admin("a@acme.com").await.unwrap(), admin("b@acme.com").await.unwrap());
        // Each one demotes the other at the same time.
        let (first, second) = tokio::join!(
            store.patch_user(&a, &b.id, role(Role::Member)),
            store.patch_user(&b, &a.id, status(UserStatus::Disabled))
        );
        assert_eq!(code(if first.is_ok() { second } else { first }), "last_admin");
        let admins = store.users().await.unwrap();
        assert_eq!(admins.iter().filter(|u| u.role == Role::Admin && u.status == UserStatus::Active).count(), 1);
    }

    #[tokio::test]
    async fn disabling_an_account_closes_every_door() {
        let (store, owner, bob) = team().await;
        store.create_session(&bob.id, "session", LATER).await.unwrap();
        store.create_invite(&bob.id, "invite", LATER).await.unwrap();
        store.create_token(&bob.id, "CLI", "token").await.unwrap();
        assert!(store.session_user("session").await.unwrap().is_some());
        assert!(store.token_user("token").await.unwrap().is_some());

        store.patch_user(&owner, &bob.id, status(UserStatus::Disabled)).await.unwrap();
        assert!(store.token_user("token").await.unwrap().is_none());
        assert_eq!(code(store.accept_invite("invite", None, "hash", None).await), "invite_expired");
        assert_eq!(code(store.create_invite(&bob.id, "again", LATER).await), "user_disabled");
        assert_eq!(code(store.create_session(&bob.id, "late", LATER).await), "account_disabled");
        assert_eq!(code(store.patch_user(&bob, &bob.id, status(UserStatus::Active)).await), "account_disabled");

        // He came in before, so he is active again, but his old session stays closed.
        let back = store.patch_user(&owner, &bob.id, status(UserStatus::Active)).await.unwrap();
        assert_eq!(back.status, UserStatus::Active);
        assert!(store.session_user("session").await.unwrap().is_none());
    }

    #[tokio::test]
    async fn an_admin_cannot_activate_someone_who_never_came_in() {
        let (store, owner, _) = team().await;
        let eve = store.create_user(NewUser { status: UserStatus::Invited, ..person("eve@acme.com") }).await.unwrap();
        let by_admin = store.patch_user(&owner, &eve.id, status(UserStatus::Active)).await.unwrap();
        assert_eq!(by_admin.status, UserStatus::Invited);
        let by_herself = store.patch_user(&eve, &eve.id, status(UserStatus::Active)).await.unwrap();
        assert_eq!(by_herself.status, UserStatus::Active);
        assert_eq!(code(store.delete_invited_user(&eve.id).await), "user_not_invited");
    }

    #[tokio::test]
    async fn an_invitation_works_once() {
        let (store, _, _) = team().await;
        let eve = store.create_user(NewUser { status: UserStatus::Invited, ..person("eve@acme.com") }).await.unwrap();
        store.create_invite(&eve.id, "old", LATER).await.unwrap();
        store.create_invite(&eve.id, "new", LATER).await.unwrap();
        assert!(store.invited_user("old").await.unwrap().is_none());
        assert_eq!(store.invited_user("new").await.unwrap().unwrap().id, eve.id);

        let accept = || store.accept_invite("new", Some("Eve".into()), "hash", Some(Locale::Fr));
        let (a, b) = tokio::join!(accept(), accept());
        let (user, refused) = if a.is_ok() { (a, b) } else { (b, a) };
        assert_eq!(code(refused), "invite_expired");
        let user = user.unwrap();
        assert_eq!((user.name.as_str(), user.status), ("Eve", UserStatus::Active));
        assert_eq!((eve.has_password, user.has_password, user.locale), (false, true, Some(Locale::Fr)));
        assert_eq!(store.password_hash(&eve.id).await.unwrap().as_deref(), Some("hash"));

        store.create_invite(&eve.id, "stale", now() - 1).await.unwrap();
        assert_eq!(code(store.accept_invite("stale", None, "hash", None).await), "invite_expired");
    }

    #[tokio::test]
    async fn a_code_works_once_and_dies_after_five_wrong_tries() {
        let store = Store::memory().unwrap();
        store.save_code("Ada@acme.com", "good", LATER).await.unwrap();
        for _ in 0..4 {
            assert!(!store.take_code("ada@acme.com", "bad").await.unwrap());
        }
        let (a, b) = tokio::join!(store.take_code("ada@acme.com", "good"), store.take_code("ada@acme.com", "good"));
        assert!(a.unwrap() ^ b.unwrap());

        store.save_code("ada@acme.com", "good", LATER).await.unwrap();
        for _ in 0..5 {
            assert!(!store.take_code("ada@acme.com", "bad").await.unwrap());
        }
        assert!(!store.take_code("ada@acme.com", "good").await.unwrap());

        store.save_code("ada@acme.com", "good", now() - 1).await.unwrap();
        assert!(!store.take_code("ada@acme.com", "good").await.unwrap());
    }

    #[tokio::test]
    async fn sessions_expire_and_are_revoked_but_one() {
        let (store, owner, _) = team().await;
        store.create_session(&owner.id, "expired", now() - 1).await.unwrap();
        assert!(store.session_user("expired").await.unwrap().is_none());
        for hash in ["here", "there"] {
            store.create_session(&owner.id, hash, LATER).await.unwrap();
        }
        assert!(store.session_user("here").await.unwrap().unwrap().last_seen_at.is_some());
        store.revoke_sessions(&owner.id, Some("here")).await.unwrap();
        assert!(store.session_user("there").await.unwrap().is_none());
        assert!(store.session_user("here").await.unwrap().is_some());
        store.revoke_sessions(&owner.id, None).await.unwrap();
        assert!(store.session_user("here").await.unwrap().is_none());
    }

    #[tokio::test]
    async fn tokens_belong_to_one_person_and_are_limited() {
        let (store, owner, bob) = team().await;
        let first = store.create_token(&owner.id, "Claude Code", "0").await.unwrap();
        assert_eq!(code(store.delete_token(&bob.id, &first.id).await), "token_not_found");
        for i in 1..MAX_TOKENS {
            store.create_token(&owner.id, "CLI", &i.to_string()).await.unwrap();
        }
        assert_eq!(code(store.create_token(&owner.id, "CLI", "more").await), "too_many_tokens");
        store.delete_token(&owner.id, &first.id).await.unwrap();
        assert!(store.token_user("0").await.unwrap().is_none());
        assert_eq!(store.tokens(&owner.id).await.unwrap().len(), 19);
    }

    #[tokio::test]
    async fn a_patch_keeps_what_it_does_not_name() {
        let (store, owner, bob) = team().await;
        let patch = UserPatch { locale: Some(Some(Locale::Fr)), color: Some("red".into()), ..Default::default() };
        store.patch_user(&bob, &bob.id, patch).await.unwrap();
        let after = store.patch_user(&owner, &bob.id, role(Role::Member)).await.unwrap();
        assert_eq!((after.locale, after.color.as_str(), after.role), (Some(Locale::Fr), "red", Role::Member));
        let same = UserPatch { email: Some("ADA@acme.com".into()), ..Default::default() };
        assert_eq!(code(store.patch_user(&bob, &bob.id, same).await), "email_taken");
        let unknown = UserPatch { color: Some("teal".into()), ..Default::default() };
        assert_eq!(code(store.patch_user(&bob, &bob.id, unknown).await), "color_unknown");
        assert_eq!(store.credentials(" BOB@acme.com ").await.unwrap().unwrap().user.id, bob.id);
    }
}
