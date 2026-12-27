//! Mentions and plain text, shared by search, notifications and prompts.

use std::collections::HashMap;

use agora_types::ALL_AGENTS;

/// Ids mentioned as `<@id>`, in order, without duplicates. Code blocks count: the sender saw a mention.
pub fn mention_ids(_text: &str) -> Vec<String> {
    todo!()
}

/// `<@id>` becomes `@Name`.
pub fn readable_mentions(_text: &str, _names: &HashMap<String, String>) -> String {
    let _ = ALL_AGENTS;
    todo!()
}

/// `@Name`, `@First` or `@Agents` typed by hand becomes a mention. A first name shared by two people stays text.
pub fn with_mentions(_text: &str, _people: &[(String, String)]) -> String {
    todo!()
}

/// Markdown as it reads: no marks, no escapes.
pub fn plain(_markdown: &str, _names: &HashMap<String, String>) -> String {
    todo!()
}

/// Lower case, no accents, ligatures split, straight apostrophes: how search compares.
pub fn fold(_text: &str) -> String {
    todo!()
}
