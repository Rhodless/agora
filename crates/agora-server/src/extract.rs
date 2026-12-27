//! What handlers ask for: a JSON body, a signed-in user, an admin.

use agora_types::User;
use axum::extract::{FromRequest, FromRequestParts, Request};
use axum::http::request::Parts;
use serde::de::DeserializeOwned;

use crate::App;
use crate::error::Failure;

/// Largest body accepted. The longest page is 2 MB; the rest is room for JSON escapes.
pub const MAX_BODY: usize = 4_000_000;

/// JSON body, read with a size limit. Fails with `invalid_body` or `body_too_large`.
pub struct Body<T>(pub T);

/// The person behind the request. In an instance without sign-in, its owner.
pub struct Me(pub User);

pub struct Admin(pub User);

impl<T: DeserializeOwned> FromRequest<App> for Body<T> {
    type Rejection = Failure;
    async fn from_request(_req: Request, _app: &App) -> Result<Self, Failure> {
        todo!()
    }
}

impl FromRequestParts<App> for Me {
    type Rejection = Failure;
    async fn from_request_parts(_parts: &mut Parts, _app: &App) -> Result<Self, Failure> {
        todo!()
    }
}

impl FromRequestParts<App> for Admin {
    type Rejection = Failure;
    async fn from_request_parts(_parts: &mut Parts, _app: &App) -> Result<Self, Failure> {
        todo!()
    }
}
