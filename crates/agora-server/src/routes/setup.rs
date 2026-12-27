//! First steps of an instance: what anyone may know about it, and who claims it.

use agora_store::{Error, NewUser, Result};
use agora_types::{
    Instance, JoinPolicy, Role, SettingsPatch, SetupOwner, SetupStage, SetupToken, SignInMode, User, UserStatus,
};
use axum::extract::State;
use axum::routing::{get, post};
use axum::{Json, Router};
use axum_extra::extract::CookieJar;
use tokio::sync::Mutex;

use super::settings::sign_in_of;
use crate::app::{App, Options};
use crate::error::{DONE, Done, Failure, Reply};
use crate::extract::{Admin, Body, Visit};
use crate::password::{digest, hash};

/// Two people may claim a new instance at the same time: the second one must not touch the settings of the first.
static CLAIM: Mutex<()> = Mutex::const_new(());

pub fn routes() -> Router<App> {
    Router::new()
        .route("/instance", get(instance))
        .route("/setup/token", post(try_token))
        .route("/setup/owner", post(claim))
        .route("/setup/finish", post(finish))
}

async fn instance(State(app): State<App>, visit: Visit) -> Reply<Instance> {
    let config = app.store.config().await?;
    // The owner is the proof: whatever a crash left in the configuration, an instance is claimed once.
    let setup = match (app.store.owner().await?, config.setup) {
        (None, _) => SetupStage::Owner,
        (Some(_), SetupStage::Done) => SetupStage::Done,
        (Some(_), _) => SetupStage::Configure,
    };
    Ok(Json(Instance {
        version: env!("CARGO_PKG_VERSION").to_owned(),
        setup,
        needs_setup_token: setup == SetupStage::Owner && needs_token(&app.options),
        open_allowed: visit.may_be_open,
        sign_in: sign_in_of(&config),
        name: config.settings.workspace_name,
        locale: config.settings.locale,
    }))
}

fn needs_token(options: &Options) -> bool {
    options.exposed || options.setup_token.is_some()
}

fn check_token(options: &Options, given: Option<&str>) -> Result<()> {
    if !needs_token(options) {
        return Ok(());
    }
    // Digests are compared, not tokens: the time it takes says nothing about how close a guess is.
    match (&options.setup_token, given) {
        (Some(expected), Some(given)) if digest(expected) == digest(given) => Ok(()),
        _ => Err(Error::forbidden("setup_token_refused")),
    }
}

/// Public, as nobody has an account yet: says at the first screen what `claim` would say at the last one.
async fn try_token(State(app): State<App>, Body(SetupToken { token }): Body<SetupToken>) -> Done {
    check_token(&app.options, Some(&token))?;
    DONE
}

async fn claim(
    State(app): State<App>,
    visit: Visit,
    Body(input): Body<SetupOwner>,
) -> Result<(CookieJar, Json<User>), Failure> {
    check_token(&app.options, input.token.as_deref())?;
    let _claim = CLAIM.lock().await;
    if app.store.owner().await?.is_some() {
        return Err(Error::conflict("already_set_up").into());
    }
    let (email, password_hash) = match input.mode {
        SignInMode::None if !visit.may_be_open => return Err(Error::forbidden("open_refused").into()),
        SignInMode::None => (None, None),
        SignInMode::Email => {
            let email = input.email.ok_or_else(|| Error::invalid("email_required"))?;
            let password = input.password.ok_or_else(|| Error::invalid("password_required"))?;
            (Some(email), Some(hash(password).await?))
        }
    };
    let settings = SettingsPatch {
        workspace_name: Some(input.workspace_name),
        locale: Some(input.locale),
        ..SettingsPatch::default()
    };
    app.store.set_sign_in(input.mode, input.domains, input.join.unwrap_or(JoinPolicy::Invite)).await?;
    app.store.patch_settings(settings).await?;
    // Last: until the owner exists, everything above can be done again.
    let owner = NewUser {
        email,
        name: input.name,
        role: Role::Admin,
        status: UserStatus::Active,
        locale: None,
        owner: true,
        password_hash,
    };
    let owner = app.store.create_user(owner).await?;
    app.store.set_setup(SetupStage::Configure).await?;
    Ok((visit.sign_in(&app, &owner.id).await?, Json(owner)))
}

async fn finish(State(app): State<App>, _: Admin) -> Done {
    app.store.set_setup(SetupStage::Done).await?;
    DONE
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_exposed_instance_is_only_claimed_with_its_link() {
        let options = |token: Option<&str>, exposed| Options {
            setup_token: token.map(str::to_owned),
            exposed,
            ..Options::default()
        };
        assert!(check_token(&options(None, false), None).is_ok());
        assert!(check_token(&options(Some("right"), true), Some("right")).is_ok());
        for given in [None, Some(""), Some("wrong"), Some("righ"), Some("right ")] {
            assert!(check_token(&options(Some("right"), true), given).is_err(), "{given:?}");
        }
        assert!(check_token(&options(None, true), None).is_err(), "no token to compare with is not a way in");
    }
}
