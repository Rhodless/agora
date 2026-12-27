use agora_types::SearchResults;

use crate::{Result, Store};

impl Store {
    /// Problems, solutions and messages, ignoring case and accents. Eight results of each at most.
    pub async fn search(&self, _query: &str) -> Result<SearchResults> {
        todo!()
    }
}
