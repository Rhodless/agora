//! Signing in, one's own account, and the people who have one. `guard` closes all of it where nobody signs in.

use agora_store::{Error, ErrorKind, LinkTo, text::clean_email};
use agora_types::*;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, HeaderName, StatusCode};
use axum::response::AppendHeaders;
use axum::routing::{get, patch, post};
use axum::{Extension, Json, Router};

use crate::App;
use crate::caller::{Address, Caller, is_known, known};
use crate::error::{DONE, Done, Failure, Reply};
use crate::password::{create_link, digest, hash, secret, verify};
use crate::throttle::Throttle;

type Cookie = (HeaderName, String);
type SignedIn = Result<(AppendHeaders<[Cookie; 2]>, Json<Person>), Failure>;

pub fn routes() -> Router<App> {
    Router::new()
        .route("/me", get(me).patch(change_me))
        .route("/me/key", post(create_key).delete(delete_key))
        .route("/sign-in", post(sign_in))
        .route("/sign-out", post(sign_out))
        .route("/links/{token}", get(read_link).post(use_link))
        .route("/people", get(people))
        .route("/people/link", post(invite))
        .route("/people/{id}", patch(change).delete(remove))
        .route("/people/{id}/link", post(renew_password))
}

/// The person behind a request that `guard` let through because there is one.
fn signed_in(caller: &Caller) -> Result<&Person, Error> {
    caller.person.as_ref().ok_or_else(|| Error::new(ErrorKind::Unauthorized, "signed_out"))
}

async fn me(State(app): State<App>, Extension(caller): Extension<Caller>) -> Reply<Me> {
    let accounts = app.has_accounts();
    let has_key = match caller.id() {
        Some(id) => app.store.has_key(id).await?,
        None => false,
    };
    let empty = accounts && caller.person.is_none() && app.store.is_empty().await?;
    Ok(Json(Me { accounts, empty, person: caller.person, has_key }))
}

async fn change_me(
    State(app): State<App>,
    Extension(throttle): Extension<Throttle>,
    Extension(caller): Extension<Caller>,
    Address(address): Address,
    headers: HeaderMap,
    Json(MePatch { name, password }): Json<MePatch>,
) -> Result<(AppendHeaders<Option<Cookie>>, Json<Person>), Failure> {
    let me = signed_in(&caller)?;
    let password = match password {
        Some(PasswordChange { current, next }) => {
            let attempt = throttle.password(&me.id, address.as_deref())?;
            let stored = app.store.credentials(&me.email).await?.map(|(_, stored)| stored);
            let right = verify(current, stored.clone()).await;
            let stored = stored.filter(|_| right).ok_or_else(|| Error::invalid("wrong_password"))?;
            attempt.forget();
            Some((stored, hash(next).await?))
        }
        None => None,
    };
    let hashes = password.as_ref().map(|(stored, next)| (stored.as_str(), next.as_str()));
    let me = app.store.change_me(&me.id, name.as_deref(), hashes, caller.session()).await?;
    Ok((AppendHeaders(password.map(|(_, next)| known(&headers, &next))), Json(me)))
}

async fn create_key(State(app): State<App>, Extension(caller): Extension<Caller>) -> Reply<NewKey> {
    let key = format!("agora_{}", secret());
    caller.store(&app).set_key(&signed_in(&caller)?.id, Some(&digest(&key))).await?;
    Ok(Json(NewKey { key }))
}

async fn delete_key(State(app): State<App>, Extension(caller): Extension<Caller>) -> Done {
    app.store.set_key(&signed_in(&caller)?.id, None).await?;
    DONE
}

/// The same answer, as slow, whether the address has an account or not.
async fn sign_in(
    State(app): State<App>,
    Extension(throttle): Extension<Throttle>,
    Extension(caller): Extension<Caller>,
    Address(address): Address,
    headers: HeaderMap,
    Json(Credentials { email, password }): Json<Credentials>,
) -> SignedIn {
    let email = clean_email(&email)?;
    let found = app.store.credentials(&email).await?;
    let stored = found.as_ref().map(|(_, stored)| stored.clone());
    let attempt = match &stored {
        Some(stored) if is_known(&headers, stored) => throttle.known(stored),
        _ => throttle.password(&email, address.as_deref()),
    }?;
    let right = verify(password, stored).await;
    let found = found.filter(|_| right);
    let (person, stored) = found.ok_or_else(|| Error::new(ErrorKind::Unauthorized, "wrong_credentials"))?;
    attempt.forget();
    Ok((caller.sign_in(&app, &headers, &person, &stored).await?, Json(person)))
}

/// Works without a session: signing out must succeed even when it is over.
async fn sign_out(
    State(app): State<App>,
    Extension(caller): Extension<Caller>,
    headers: HeaderMap,
) -> Result<([Cookie; 1], StatusCode), Failure> {
    Ok((caller.sign_out(&app, &headers).await?, StatusCode::NO_CONTENT))
}

async fn read_link(State(app): State<App>, Path(token): Path<String>) -> Reply<LinkInfo> {
    Ok(Json(LinkInfo { person: app.store.link(&digest(&token)).await? }))
}

async fn use_link(
    State(app): State<App>,
    Extension(caller): Extension<Caller>,
    Path(token): Path<String>,
    headers: HeaderMap,
    Json(LinkUse { name, email, password }): Json<LinkUse>,
) -> SignedIn {
    let link = digest(&token);
    // Before the costly part. Checked again when the link is used.
    app.store.link(&link).await?;
    let password = hash(password).await?;
    let (name, email) = (name.unwrap_or_default(), email.unwrap_or_default());
    let person = app.store.use_link(&link, &name, &email, &password).await?;
    Ok((caller.sign_in(&app, &headers, &person, &password).await?, Json(person)))
}

async fn people(State(app): State<App>) -> Reply<Vec<Person>> {
    Ok(Json(app.store.people().await?))
}

async fn invite(State(app): State<App>, Extension(caller): Extension<Caller>) -> Reply<NewLink> {
    Ok(Json(create_link(&caller.store(&app), LinkTo::Team).await?))
}

async fn renew_password(
    State(app): State<App>,
    Extension(caller): Extension<Caller>,
    Path(id): Path<String>,
) -> Reply<NewLink> {
    Ok(Json(create_link(&caller.store(&app), LinkTo::Password(id)).await?))
}

async fn change(
    State(app): State<App>,
    Path(id): Path<String>,
    Json(PersonPatch { admin }): Json<PersonPatch>,
) -> Reply<Person> {
    Ok(Json(app.store.set_admin(&id, admin).await?))
}

async fn remove(State(app): State<App>, Path(id): Path<String>) -> Done {
    app.store.remove_person(&id).await?;
    DONE
}
