//! Workspace, sign-in and mail server.

use agora_store::{Config, Error, Result, StoredMail, UserPatch};
use agora_types::{
    MailSettings, MailTest, MailUpdate, Settings, SettingsPatch, SignIn, SignInMode, SignInUpdate, User,
};
use axum::extract::State;
use axum::routing::{get, post};
use axum::{Json, Router};
use axum_extra::extract::CookieJar;

use crate::app::App;
use crate::error::{DONE, Done, Failure, Reply};
use crate::extract::{Admin, Body, Me, Visit};
use crate::mail::{self, Letter};
use crate::password::hash;

pub fn routes() -> Router<App> {
    Router::new()
        .route("/settings", get(read).patch(change))
        .route("/settings/sign-in", get(read_sign_in).put(change_sign_in))
        .route("/settings/mail", get(read_mail).put(change_mail).delete(remove_mail))
        .route("/settings/mail/test", post(test_mail))
}

async fn read(State(app): State<App>, _: Me) -> Reply<Settings> {
    Ok(Json(app.store.config().await?.settings))
}

async fn change(State(app): State<App>, _: Admin, Body(patch): Body<SettingsPatch>) -> Reply<Settings> {
    Ok(Json(app.store.patch_settings(patch).await?))
}

pub fn sign_in_of(config: &Config) -> SignIn {
    SignIn {
        mode: config.mode,
        domains: config.domains.clone(),
        join: config.join,
        email_codes: config.mode == SignInMode::Email && config.mail.is_some(),
    }
}

async fn read_sign_in(State(app): State<App>, _: Me) -> Reply<SignIn> {
    Ok(Json(sign_in_of(&app.store.config().await?)))
}

/// Switches between a personal instance and a team.
///
/// - `none` → `email`: whoever is at this machine is the owner, so they choose the owner's address and password here,
///   and stay signed in. Accounts and sessions of a former team work again.
/// - `email` → `none`: from then on, whoever is at this machine acts as the owner. Only the owner can decide that, and
///   only where the server may answer without sign-in. Other accounts are kept, and cannot sign in meanwhile.
async fn change_sign_in(
    State(app): State<App>,
    visit: Visit,
    Admin(admin): Admin,
    Body(input): Body<SignInUpdate>,
) -> Result<(CookieJar, Json<SignIn>), Failure> {
    let current = app.store.config().await?.mode;
    if input.mode == SignInMode::None && current == SignInMode::Email {
        owner_only(&admin)?;
        if !visit.may_be_open {
            return Err(Error::forbidden("open_refused").into());
        }
    }
    let becomes_team = input.mode == SignInMode::Email && current == SignInMode::None;
    if becomes_team {
        // Only here: in a team, an admin could take the owner's account over by sending an address and a password.
        give_credentials(&app, &admin, input.email, input.password).await?;
    }
    app.store.set_sign_in(input.mode, input.domains, input.join).await?;
    let jar = if becomes_team { visit.sign_in(&app, &admin.id).await? } else { CookieJar::new() };
    Ok((jar, Json(sign_in_of(&app.store.config().await?))))
}

fn owner_only(admin: &User) -> Result<()> {
    if admin.owner { Ok(()) } else { Err(Error::forbidden("owner_only")) }
}

/// The owner needs a way back in before sign-in is required.
async fn give_credentials(app: &App, owner: &User, email: Option<String>, password: Option<String>) -> Result<()> {
    if owner.email.is_none() && email.is_none() {
        return Err(Error::invalid("email_required"));
    }
    if password.is_none() && app.store.password_hash(&owner.id).await?.is_none() {
        return Err(Error::invalid("password_required"));
    }
    let password_hash = match password {
        Some(password) => Some(hash(password).await?),
        None => None,
    };
    if password_hash.is_some() {
        app.store.revoke_sessions(&owner.id, None).await?;
    }
    app.store.patch_user(owner, &owner.id, UserPatch { email, password_hash, ..UserPatch::default() }).await?;
    Ok(())
}

fn mail_of(mail: StoredMail) -> MailSettings {
    MailSettings {
        host: mail.host,
        port: mail.port,
        username: mail.username,
        from: mail.from,
        has_password: mail.password.is_some(),
    }
}

async fn read_mail(State(app): State<App>, _: Admin) -> Reply<Option<MailSettings>> {
    Ok(Json(app.store.config().await?.mail.map(mail_of)))
}

/// Sign-in codes go through this server: whoever runs it can sign in as anyone, the owner included.
async fn change_mail(
    State(app): State<App>,
    Admin(admin): Admin,
    Body(input): Body<MailUpdate>,
) -> Reply<MailSettings> {
    owner_only(&admin)?;
    let (host, username, from) = (input.host.trim(), input.username.trim(), input.from.trim());
    mail::check(host, input.port, from)?;
    let password = match input.password {
        Some(clear) => (!clear.is_empty()).then(|| app.secrets.seal(&clear)),
        // Kept only for the account it was given for: another server would receive it in clear.
        None => app
            .store
            .config()
            .await?
            .mail
            .filter(|m| (m.host.as_str(), m.port, m.username.as_str()) == (host, input.port, username))
            .and_then(|m| m.password),
    };
    let mail = StoredMail {
        host: host.to_owned(),
        port: input.port,
        username: username.to_owned(),
        from: from.to_owned(),
        password,
    };
    app.store.set_mail(Some(mail.clone())).await?;
    Ok(Json(mail_of(mail)))
}

async fn remove_mail(State(app): State<App>, Admin(admin): Admin) -> Done {
    owner_only(&admin)?;
    app.store.set_mail(None).await?;
    DONE
}

async fn test_mail(State(app): State<App>, Admin(admin): Admin, Body(input): Body<MailTest>) -> Done {
    mail::send(&app, input.to.trim(), admin.locale, Letter::Test).await?;
    DONE
}
