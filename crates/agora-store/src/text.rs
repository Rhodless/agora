//! What people type, checked and compared.

use unicode_normalization::char::{decompose_canonical, is_combining_mark};

use crate::{Error, Result};

const MAX_NAME: usize = 80;

/// `text` as given, or `code` when it is longer than `max` characters.
pub(crate) fn limited(text: &str, max: usize, code: &str) -> Result<String> {
    if text.chars().count() > max {
        return Err(Error::invalid(code).with("max", max));
    }
    Ok(text.to_owned())
}

/// The name of an agent or a provider.
pub(crate) fn clean_name(raw: &str) -> Result<String> {
    let name = raw.trim();
    if name.is_empty() {
        return Err(Error::invalid("name_required"));
    }
    limited(name, MAX_NAME, "name_too_long")
}

/// Lower case, no accents, ligatures split, straight apostrophes: how search compares.
pub fn fold(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        if c.is_ascii() {
            out.push(c.to_ascii_lowercase());
        } else {
            decompose_canonical(c, |part| fold_part(part, &mut out));
        }
    }
    out
}

fn fold_part(c: char, out: &mut String) {
    match c {
        'œ' | 'Œ' => out.push_str("oe"),
        'æ' | 'Æ' => out.push_str("ae"),
        '’' | '‘' => out.push('\''),
        _ if is_combining_mark(c) => {}
        _ => out.extend(c.to_lowercase()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fold_ignores_case_accents_and_typography() {
        assert_eq!(fold("Élève À L’ŒUVRE"), "eleve a l'oeuvre");
        assert_eq!(fold("ABC"), "abc");
        assert_eq!(fold("E\u{301}t"), "et");
    }
}
