//! Members, their own account, and the keys of their outside tools.

use agora_store::{Error, NewUser, Result, Store, UserPatch, now};
use agora_types::{
    ApiToken, CreatedToken, InviteLink, Invited, MePatch, MemberPatch, Millis, NewMember, NewToken, User, UserStatus,
};
use axum::extract::{Path, State};
use axum::routing::{delete, get, patch, post};
use axum::{Extension, Json, Router};

use super::auth::{in_domains, team};
use crate::app::App;
use crate::error::{DONE, Done, Reply};
use crate::extract::{Admin, Body, Me, Visit};
use crate::mail::{self, Letter};
use crate::password::{digest, hash, secret, verify};
use crate::throttle::Throttle;

const LINK_DAYS: i64 = 7;
/// How long after signing in someone may choose their first password. An old session proves less: it may be a stolen one.
const FRESH: Millis = 3_600_000;

pub fn routes() -> Router<App> {
    Router::new()
        .route("/me", get(me).patch(change_me))
        .route("/users", get(list).post(invite))
        .route("/users/{id}", patch(change).delete(remove))
        .route("/users/{id}/link", post(renew_link))
        .route("/tokens", get(tokens).post(create_token))
        .route("/tokens/{id}", delete(delete_token))
}

/// Path of a page where `user_id` chooses a password. Works once, and replaces the previous link.
pub async fn create_link(store: &Store, user_id: &str) -> Result<String> {
    let token = secret();
    store.create_invite(user_id, &digest(&token), now() + LINK_DAYS * 24 * 3_600_000).await?;
    Ok(format!("/invite/{token}"))
}

/// A key for the MCP server, in clear: the only time it can be read.
pub async fn create_key(store: &Store, user_id: &str, name: &str) -> Result<(ApiToken, String)> {
    let key = format!("agora_{}", secret());
    Ok((store.create_token(user_id, name, &digest(&key)).await?, key))
}

async fn me(Me(user): Me) -> Json<User> {
    Json(user)
}

async fn change_me(
    State(app): State<App>,
    Extension(throttle): Extension<Throttle>,
    visit: Visit,
    Me(user): Me,
    Body(input): Body<MePatch>,
) -> Reply<User> {
    let password_hash = match input.password {
        Some(change) => {
            let attempt = throttle.password(&user.id, &visit.ip)?;
            may_change_password(&app, &visit, &user, change.current).await?;
            attempt.forget();
            Some(hash(change.next).await?)
        }
        None => None,
    };
    let changes_password = password_hash.is_some();
    let patch =
        UserPatch { name: input.name, color: input.color, locale: input.locale, password_hash, ..UserPatch::default() };
    let user = app.store.patch_user(&user, &user.id, patch).await?;
    if changes_password {
        app.store.revoke_sessions(&user.id, visit.session().as_deref()).await?;
    }
    Ok(Json(user))
}

/// The current password, or a recent sign-in from someone who has none: they came in with a code sent by email.
async fn may_change_password(app: &App, visit: &Visit, user: &User, current: Option<String>) -> Result<()> {
    if let Some(stored) = app.store.password_hash(&user.id).await? {
        let right = verify(current.unwrap_or_default(), Some(stored)).await;
        return if right { Ok(()) } else { Err(Error::invalid("wrong_password")) };
    }
    let opened_at = match visit.session() {
        Some(session) => app.store.session_opened_at(&session).await?,
        None => None,
    };
    if is_fresh(opened_at, now()) { Ok(()) } else { Err(Error::forbidden("sign_in_again")) }
}

fn is_fresh(opened_at: Option<Millis>, now: Millis) -> bool {
    opened_at.is_some_and(|at| now - at < FRESH)
}

async fn list(State(app): State<App>, _: Me) -> Reply<Vec<User>> {
    Ok(Json(app.store.users().await?))
}

async fn invite(
    State(app): State<App>,
    visit: Visit,
    Admin(admin): Admin,
    Body(input): Body<NewMember>,
) -> Reply<Invited> {
    let config = team(&app).await?;
    if !config.domains.is_empty() && !in_domains(&config, input.email.trim()) {
        return Err(Error::invalid("email_outside_domains").with("domains", config.domains.join(", ")).into());
    }
    let user = NewUser {
        email: Some(input.email),
        name: input.name,
        role: input.role,
        status: UserStatus::Invited,
        locale: None,
        owner: false,
        password_hash: None,
    };
    let user = app.store.create_user(user).await?;
    let link = send_link(&app, &visit, &admin, &user).await?;
    Ok(Json(Invited { user, link }))
}

async fn renew_link(
    State(app): State<App>,
    visit: Visit,
    Admin(admin): Admin,
    Path(id): Path<String>,
) -> Reply<InviteLink> {
    team(&app).await?;
    let user = app.store.user(&id).await?.ok_or_else(|| Error::not_found("user_not_found"))?;
    if user.owner && user.id != admin.id {
        return Err(Error::forbidden("owner_protected").into());
    }
    Ok(Json(send_link(&app, &visit, &admin, &user).await?))
}

/// Creates a link and emails it when a mail server is set. The link still works when the email fails.
async fn send_link(app: &App, visit: &Visit, admin: &User, user: &User) -> Result<InviteLink> {
    let link = create_link(&app.store, &user.id).await?;
    let (Some(to), Some(_)) = (&user.email, app.store.config().await?.mail) else {
        return Ok(InviteLink { link, emailed: false, email_error: None });
    };
    let base = app.options.public_url.as_deref().unwrap_or(&visit.origin).trim_end_matches('/');
    let url = format!("{base}{link}");
    let letter = match user.status {
        UserStatus::Invited => Letter::Invitation { by: &admin.name, url: &url },
        _ => Letter::NewPassword { url: &url },
    };
    let sent = mail::send(app, to, user.locale, letter).await;
    if let Err(e) = &sent {
        tracing::warn!(error = ?e, "a link could not be emailed");
    }
    Ok(InviteLink { link, emailed: sent.is_ok(), email_error: sent.err().map(|e| e.note) })
}

async fn change(
    State(app): State<App>,
    Admin(admin): Admin,
    Path(id): Path<String>,
    Body(input): Body<MemberPatch>,
) -> Reply<User> {
    let patch = UserPatch { name: input.name, role: input.role, status: input.status, ..UserPatch::default() };
    Ok(Json(app.store.patch_user(&admin, &id, patch).await?))
}

async fn remove(State(app): State<App>, _: Admin, Path(id): Path<String>) -> Done {
    app.store.delete_invited_user(&id).await?;
    DONE
}

async fn tokens(State(app): State<App>, Me(user): Me) -> Reply<Vec<ApiToken>> {
    Ok(Json(app.store.tokens(&user.id).await?))
}

async fn create_token(State(app): State<App>, Me(user): Me, Body(input): Body<NewToken>) -> Reply<CreatedToken> {
    let (token, secret) = create_key(&app.store, &user.id, &input.name).await?;
    Ok(Json(CreatedToken { token, secret }))
}

async fn delete_token(State(app): State<App>, Me(user): Me, Path(id): Path<String>) -> Done {
    app.store.delete_token(&user.id, &id).await?;
    DONE
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_first_password_takes_a_session_of_the_last_hour() {
        assert!(is_fresh(Some(1000), 1000 + FRESH - 1));
        assert!(!is_fresh(Some(1000), 1000 + FRESH));
        assert!(!is_fresh(None, 1000), "no session, no proof");
    }
}
