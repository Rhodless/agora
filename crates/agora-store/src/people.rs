use agora_types::*;

use crate::{Result, Store};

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

/// Secrets are stored hashed: every `*_hash` is the SHA-256 of a random token, hex encoded.
impl Store {
    pub async fn users(&self) -> Result<Vec<User>> {
        todo!()
    }
    pub async fn user(&self, _id: &str) -> Result<Option<User>> {
        todo!()
    }
    pub async fn owner(&self) -> Result<Option<User>> {
        todo!()
    }
    pub async fn credentials(&self, _email: &str) -> Result<Option<Credentials>> {
        todo!()
    }
    pub async fn password_hash(&self, _user_id: &str) -> Result<Option<String>> {
        todo!()
    }
    /// `email_taken` when the address already has an account. Creating a second owner fails with `already_set_up`.
    pub async fn create_user(&self, _user: NewUser) -> Result<User> {
        todo!()
    }
    /// `by` is who asks: nobody else edits the owner, and nobody gives up their own admin role.
    pub async fn patch_user(&self, _by: &User, _id: &str, _patch: UserPatch) -> Result<User> {
        todo!()
    }
    /// Only for accounts that never signed in.
    pub async fn delete_invited_user(&self, _id: &str) -> Result<()> {
        todo!()
    }

    pub async fn create_session(&self, _user_id: &str, _token_hash: &str, _expires_at: Millis) -> Result<()> {
        todo!()
    }
    /// Active user behind a live session. Refreshes `last_seen_at` at most once a minute.
    pub async fn session_user(&self, _token_hash: &str) -> Result<Option<User>> {
        todo!()
    }
    pub async fn delete_session(&self, _token_hash: &str) -> Result<()> {
        todo!()
    }
    /// Signs the user out everywhere, except from the session `keep`.
    pub async fn revoke_sessions(&self, _user_id: &str, _keep: Option<&str>) -> Result<()> {
        todo!()
    }

    /// Single-use link to choose a password. Replaces the previous one.
    pub async fn create_invite(&self, _user_id: &str, _token_hash: &str, _expires_at: Millis) -> Result<()> {
        todo!()
    }
    pub async fn invited_user(&self, _token_hash: &str) -> Result<Option<User>> {
        todo!()
    }
    /// Activates the account and burns the link, atomically. `invite_expired` when it is gone.
    pub async fn accept_invite(&self, _token_hash: &str, _name: Option<String>, _password_hash: &str) -> Result<User> {
        todo!()
    }

    /// Sign-in code sent by email. Replaces the previous one for this address.
    pub async fn save_code(&self, _email: &str, _code_hash: &str, _expires_at: Millis) -> Result<()> {
        todo!()
    }
    /// Burns the code when it matches. After five wrong tries the code is dead.
    pub async fn take_code(&self, _email: &str, _code_hash: &str) -> Result<bool> {
        todo!()
    }

    pub async fn tokens(&self, _user_id: &str) -> Result<Vec<ApiToken>> {
        todo!()
    }
    pub async fn create_token(&self, _user_id: &str, _name: &str, _token_hash: &str) -> Result<ApiToken> {
        todo!()
    }
    pub async fn delete_token(&self, _user_id: &str, _id: &str) -> Result<()> {
        todo!()
    }
    pub async fn token_user(&self, _token_hash: &str) -> Result<Option<User>> {
        todo!()
    }

    /// Names of every user and agent, deleted ones included, by id.
    pub async fn names(&self) -> Result<std::collections::HashMap<String, String>> {
        todo!()
    }
}
