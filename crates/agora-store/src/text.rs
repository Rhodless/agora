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
    // These join letters and emoji: alone, they show nothing.
    if name.chars().all(|c| matches!(c, '\u{200c}' | '\u{200d}')) {
        return Err(Error::invalid("name_required"));
    }
    if name.chars().any(is_hidden) {
        return Err(Error::invalid("name_invalid"));
    }
    limited(name, MAX_NAME, "name_too_long")
}

/// A name as it can be printed, in a terminal too. One given before `clean_name` refused them may hold characters that give
/// orders to it, or that turn the text around.
pub fn printable(name: &str) -> String {
    name.chars().filter(|c| !is_hidden(*c)).collect()
}

/// Control characters, those that set the direction of the text, and spaces without a width.
fn is_hidden(c: char) -> bool {
    let is_format = matches!(c, '\u{ad}' | '\u{61c}' | '\u{200b}' | '\u{200e}' | '\u{200f}' | '\u{feff}');
    c.is_control() || is_format || matches!(c, '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{206f}')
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
    fn a_name_holds_nothing_that_hides_or_turns_the_text_around() {
        let code = |name: &str| clean_name(name).err().map(|e| e.note.code).unwrap_or_default();
        for name in
            ["Ada\u{1b}[31m", "Ada\u{202e}", "\u{2066}Ada", "A\u{200b}da", "Ada\nLovelace", "A\u{85}da", "\u{feff}Ada"]
        {
            assert_eq!(code(name), "name_invalid", "{name:?}");
            assert!(!printable(name).chars().any(is_hidden), "{name:?}");
        }
        assert_eq!(printable("\u{1b}[31mRED\u{202e}"), "[31mRED");
        // Emoji and Persian join letters with characters of their own. Alone, they show nothing.
        for name in ["Zoé Łuk", "نرگس‌سادات", "👩\u{200d}🔬", "山田 太郎"] {
            assert_eq!((code(name).as_str(), printable(name).as_str()), ("", name));
        }
        for name in ["", " ", "\u{200d}\u{200c}"] {
            assert_eq!(code(name), "name_required", "{name:?}");
        }
    }

    #[test]
    fn fold_ignores_case_accents_and_typography() {
        assert_eq!(fold("Élève À L’ŒUVRE"), "eleve a l'oeuvre");
        assert_eq!(fold("ABC"), "abc");
        assert_eq!(fold("E\u{301}t"), "et");
    }
}
