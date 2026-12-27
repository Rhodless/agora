//! Getting in: password, code sent by email, invitation.

use agora_store::{Config, Error, ErrorKind, NewUser, Result, UserPatch, now};
use agora_types::{
    Acceptance, CodeAnswer, CodeRequest, Invitation, JoinPolicy, Locale, Login, Role, SignInMode, User, UserStatus,
};
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Extension, Json, Router};
use axum_extra::extract::CookieJar;
use rand::RngExt;

use crate::app::App;
use crate::error::{DONE, Done, Failure, Reply};
use crate::extract::{Body, Visit};
use crate::mail::{self, Letter};
use crate::password::{digest, hash, verify};
use crate::throttle::Throttle;

const CODE_MINUTES: i64 = 10;

type SignedIn = Result<(CookieJar, Json<User>), Failure>;

pub fn routes() -> Router<App> {
    Router::new()
        .route("/auth/login", post(login))
        .route("/auth/logout", post(logout))
        .route("/auth/code", post(send_code))
        .route("/auth/code/verify", post(verify_code))
        .route("/auth/invites/{token}", get(invitation).post(accept))
}

/// The configuration of an instance where people sign in.
pub async fn team(app: &App) -> Result<Config> {
    let config = app.store.config().await?;
    match config.mode {
        SignInMode::Email => Ok(config),
        SignInMode::None => Err(Error::conflict("sign_in_off")),
    }
}

/// Whether the address belongs to one of the company's domains.
pub fn in_domains(config: &Config, email: &str) -> bool {
    email.rsplit_once('@').is_some_and(|(_, domain)| config.domains.iter().any(|d| d.eq_ignore_ascii_case(domain)))
}

/// As accounts and tries are counted. The store does the real validation when it creates an account.
fn address(raw: &str) -> Result<String> {
    let email = raw.trim().to_lowercase();
    if email.len() > 254 || !email.contains('@') {
        return Err(Error::invalid("email_invalid"));
    }
    Ok(email)
}

async fn login(
    State(app): State<App>,
    Extension(throttle): Extension<Throttle>,
    visit: Visit,
    Body(input): Body<Login>,
) -> SignedIn {
    team(&app).await?;
    let email = address(&input.email)?;
    let attempt = throttle.password(&email, &visit.ip)?;
    let (user, stored) = app.store.credentials(&email).await?.map(|c| (c.user, c.password_hash)).unzip();
    let right = verify(input.password, stored.flatten()).await;
    let user = user.filter(|_| right).ok_or_else(|| Error::new(ErrorKind::Unauthorized, "wrong_credentials"))?;
    attempt.forget();
    Ok((visit.sign_in(&app, &user.id).await?, Json(user)))
}

/// Works without a session: signing out must succeed even when it has expired.
async fn logout(State(app): State<App>, visit: Visit) -> Result<(CookieJar, StatusCode), Failure> {
    Ok((visit.sign_out(&app).await?, StatusCode::NO_CONTENT))
}

/// Always the same answer, as fast for everyone: it must not tell who has an account.
async fn send_code(
    State(app): State<App>,
    Extension(throttle): Extension<Throttle>,
    visit: Visit,
    Body(input): Body<CodeRequest>,
) -> Done {
    let config = team(&app).await?;
    if config.mail.is_none() {
        return Err(Error::conflict("mail_not_configured").into());
    }
    let email = address(&input.email)?;
    // Counted apart from wrong codes, and never forgotten: each request sends an email.
    let _counted = throttle.code("send", &email, &visit.ip)?;
    tokio::spawn(async move {
        if let Err(e) = deliver_code(&app, &config, &email, input.locale).await {
            tracing::warn!(error = ?e, "a sign-in code could not be sent");
        }
    });
    DONE
}

/// `shown`: the language of the page, for whoever has not chosen one.
async fn deliver_code(app: &App, config: &Config, email: &str, shown: Option<Locale>) -> Result<()> {
    let user = app.store.credentials(email).await?.map(|c| c.user);
    let welcome = match &user {
        Some(user) => user.status != UserStatus::Disabled,
        None => may_join(config, email),
    };
    if !welcome {
        return Ok(());
    }
    let code = format!("{:06}", rand::rng().random_range(0..1_000_000));
    app.store.save_code(email, &code_digest(email, &code), now() + CODE_MINUTES * 60_000).await?;
    let locale = user.and_then(|u| u.locale).or(shown);
    mail::send(app, email, locale, Letter::Code { code: &code, minutes: CODE_MINUTES }).await
}

fn may_join(config: &Config, email: &str) -> bool {
    config.join == JoinPolicy::Domain && in_domains(config, email)
}

/// The address is part of it, so that equal codes do not look alike in the database.
fn code_digest(email: &str, code: &str) -> String {
    digest(&format!("{email} {code}"))
}

async fn verify_code(
    State(app): State<App>,
    Extension(throttle): Extension<Throttle>,
    visit: Visit,
    Body(input): Body<CodeAnswer>,
) -> SignedIn {
    let config = team(&app).await?;
    let email = address(&input.email)?;
    let attempt = throttle.code("try", &email, &visit.ip)?;
    // Mail apps and people add spaces.
    let code: String = input.code.chars().filter(char::is_ascii_digit).collect();
    if !app.store.take_code(&email, &code_digest(&email, &code)).await? {
        return Err(Error::invalid("code_refused").into());
    }
    attempt.forget();
    let user = proven(&app, &config, email, input.locale).await?;
    Ok((visit.sign_in(&app, &user.id).await?, Json(user)))
}

/// The account of someone who proved that they read this address. An invitation is accepted by the same proof.
async fn proven(app: &App, config: &Config, email: String, shown: Option<Locale>) -> Result<User> {
    let locale = own_locale(config, shown);
    match app.store.credentials(&email).await?.map(|c| c.user) {
        Some(user) if user.status == UserStatus::Invited => {
            let locale = user.locale.is_none().then_some(locale);
            let active = UserPatch { status: Some(UserStatus::Active), locale, ..UserPatch::default() };
            app.store.patch_user(&user, &user.id, active).await
        }
        Some(user) => Ok(user),
        None if may_join(config, &email) => {
            let user = NewUser {
                name: name_from(&email),
                email: Some(email),
                role: Role::Member,
                status: UserStatus::Active,
                locale,
                owner: false,
                password_hash: None,
            };
            app.store.create_user(user).await
        }
        // The rules changed while the code was on its way.
        None => Err(Error::invalid("code_refused")),
    }
}

/// The language to keep on a new account: none when it is that of the workspace, which the account then follows.
fn own_locale(config: &Config, shown: Option<Locale>) -> Option<Locale> {
    shown.filter(|locale| *locale != config.settings.locale)
}

/// `ada.king-lovelace+agora@acme.com` → `Ada King Lovelace`. People can change it.
fn name_from(email: &str) -> String {
    let local = email.split(['@', '+']).next().unwrap_or(email);
    let words = local.split(['.', '_', '-']).map(|word| word.trim_matches(|c: char| c.is_ascii_digit()));
    let words: Vec<String> = words
        .filter_map(|word| {
            let mut letters = word.chars();
            Some(letters.next()?.to_uppercase().chain(letters).collect())
        })
        .collect();
    if words.is_empty() { local.to_owned() } else { words.join(" ") }
}

async fn invitation(State(app): State<App>, Path(token): Path<String>) -> Reply<Invitation> {
    let user = invited(&app, &digest(&token)).await?;
    Ok(Json(Invitation { email: user.email, name: user.name, active: user.status == UserStatus::Active }))
}

async fn invited(app: &App, token_hash: &str) -> Result<User> {
    app.store.invited_user(token_hash).await?.ok_or_else(|| Error::not_found("invite_expired"))
}

async fn accept(
    State(app): State<App>,
    visit: Visit,
    Path(token): Path<String>,
    Body(input): Body<Acceptance>,
) -> SignedIn {
    let token_hash = digest(&token);
    // Checked before the costly part. The store checks again when it burns the link.
    invited(&app, &token_hash).await?;
    let password_hash = hash(input.password).await?;
    let locale = own_locale(&app.store.config().await?, input.locale);
    let user = app.store.accept_invite(&token_hash, input.name, &password_hash, locale).await?;
    Ok((visit.sign_in(&app, &user.id).await?, Json(user)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_name_is_guessed_from_the_address() {
        for (email, name) in [
            ("ada@acme.com", "Ada"),
            ("ada.lovelace@acme.com", "Ada Lovelace"),
            ("ada_king-lovelace+agora@acme.com", "Ada King Lovelace"),
            ("ada.lovelace2@acme.com", "Ada Lovelace"),
            ("42@acme.com", "42"),
        ] {
            assert_eq!(name_from(email), name, "{email}");
        }
    }

    #[test]
    fn addresses_are_counted_the_same_however_they_are_typed() {
        assert_eq!(address("  Ada@ACME.com ").unwrap(), "ada@acme.com");
        assert!(address("ada").is_err());
        assert!(address(&format!("{}@acme.com", "a".repeat(300))).is_err());
    }
}
