//! Typed values in and out of text columns.

use std::error::Error;
use std::str::FromStr;

use rusqlite::Row;
use rusqlite::types::{Type, ValueRef};
use serde::Serialize;
use serde::de::DeserializeOwned;

/// An enum stored as its wire value.
pub(crate) fn text<T>(row: &Row<'_>, column: &str) -> rusqlite::Result<T>
where
    T: FromStr<Err: Error + Send + Sync + 'static>,
{
    let index = row.as_ref().column_index(column)?;
    row.get_ref(index)?.as_str()?.parse().map_err(|e| conversion(index, e))
}

/// A value stored as JSON. `NULL` reads as `null`, so nullable columns decode into an `Option`.
pub(crate) fn json<T: DeserializeOwned>(row: &Row<'_>, column: &str) -> rusqlite::Result<T> {
    let index = row.as_ref().column_index(column)?;
    let stored = match row.get_ref(index)? {
        ValueRef::Null => "null",
        value => value.as_str()?,
    };
    serde_json::from_str(stored).map_err(|e| conversion(index, e))
}

pub(crate) fn to_json<T: Serialize>(value: &T) -> String {
    serde_json::to_string(value).expect("wire types have text keys and derived impls, which cannot fail")
}

fn conversion<E>(index: usize, e: E) -> rusqlite::Error
where
    E: Error + Send + Sync + 'static,
{
    rusqlite::Error::FromSqlConversionFailure(index, Type::Text, Box::new(e))
}
