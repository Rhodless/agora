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

/// The name of a person, an agent or a provider.
pub(crate) fn clean_name(raw: &str) -> Result<String> {
    let name = raw.trim();
    if name.is_empty() {
        return Err(Error::invalid("name_required"));
    }
    limited(name, MAX_NAME, "name_too_long")
}

/// Lower case, and plausible. Nothing is ever sent there: it only tells people apart.
pub fn clean_email(raw: &str) -> Result<String> {
    let email = raw.trim().to_ascii_lowercase();
    let is_local = |name: &str| {
        name.len() <= 64
            && name.bytes().all(|b| b.is_ascii_alphanumeric() || b".!#$%&'*+/=?^_`{|}~-".contains(&b))
            && !name.split('.').any(str::is_empty)
    };
    let is_label =
        |label: &str| (1..=63).contains(&label.len()) && label.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-');
    let is_host = |host: &str| host.len() <= 253 && host.contains('.') && host.split('.').all(is_label);
    match email.split_once('@') {
        Some((name, host)) if is_local(name) && is_host(host) => Ok(email),
        _ => Err(Error::invalid("email_invalid")),
    }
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
    fn addresses_are_lower_cased_and_sane() {
        assert_eq!(clean_email("  Ada.L+x@Example.COM ").unwrap(), "ada.l+x@example.com");
        for bad in ["", "ada", "@example.com", "a@example", "a@b@example.com", "a b@example.com", "a..b@example.com"] {
            assert_eq!(clean_email(bad).unwrap_err().note.code, "email_invalid", "{bad}");
        }
        for bad in ["<a>@example.com", "é@example.com", "a@example..com", "a@example.com/"] {
            assert_eq!(clean_email(bad).unwrap_err().note.code, "email_invalid", "{bad}");
        }
    }

    #[test]
    fn fold_ignores_case_accents_and_typography() {
        assert_eq!(fold("Élève À L’ŒUVRE"), "eleve a l'oeuvre");
        assert_eq!(fold("ABC"), "abc");
        assert_eq!(fold("E\u{301}t"), "et");
    }
}
