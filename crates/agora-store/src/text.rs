//! Mentions and plain text, shared by search, notifications and prompts.

use std::collections::HashMap;
use std::iter::repeat_n;
use std::ops::Range;

use agora_types::ALL_AGENTS;
use pulldown_cmark::{Event, Options, Parser, Tag, TagEnd};
use unicode_normalization::char::{decompose_canonical, is_combining_mark};

use crate::{Error, Result};

/// `text` as given, or `code` when it is longer than `max` characters.
pub(crate) fn limited(text: &str, max: usize, code: &str) -> Result<String> {
    if text.chars().count() > max {
        return Err(Error::invalid(code).with("max", max));
    }
    Ok(text.to_owned())
}

/// Every `<@id>`, with its place in the text.
fn mentions(text: &str) -> impl Iterator<Item = (Range<usize>, &str)> {
    text.match_indices("<@").filter_map(move |(start, open)| {
        let rest = &text[start + open.len()..];
        let len = rest.find(|c: char| !c.is_ascii_alphanumeric() && c != '-' && c != '_')?;
        let found = len > 0 && rest[len..].starts_with('>');
        found.then(|| (start..start + open.len() + len + 1, &rest[..len]))
    })
}

fn replace_mentions(text: &str, mut with: impl FnMut(&str, &mut String)) -> String {
    let mut out = String::with_capacity(text.len());
    let mut done = 0;
    for (place, id) in mentions(text) {
        out.push_str(&text[done..place.start]);
        with(id, &mut out);
        done = place.end;
    }
    out.push_str(&text[done..]);
    out
}

/// Ids mentioned as `<@id>`, in order, without duplicates. Code blocks count: the sender saw a mention.
pub fn mention_ids(text: &str) -> Vec<String> {
    let mut ids: Vec<String> = Vec::new();
    for (_, id) in mentions(text) {
        if !ids.iter().any(|known| known == id) {
            ids.push(id.to_owned());
        }
    }
    ids
}

/// `<@id>` becomes `@Name`.
pub fn readable_mentions(text: &str, names: &HashMap<String, String>) -> String {
    replace_mentions(text, |id, out| {
        out.push('@');
        out.push_str(name_of(id, names));
    })
}

fn name_of<'a>(id: &str, names: &'a HashMap<String, String>) -> &'a str {
    if id == ALL_AGENTS { "Agents" } else { names.get(id).map_or("unknown", String::as_str) }
}

/// `@Name`, `@First` or `@Agents` typed by hand becomes a mention. A first name shared by two people stays text.
/// `people` are pairs of id and name.
pub fn with_mentions(text: &str, people: &[(String, String)]) -> String {
    let known = callable_names(people);
    let mut out = String::with_capacity(text.len());
    let mut done = 0;
    for (at, _) in text.match_indices('@') {
        let glued = |c: char| c.is_alphanumeric() || "<@._-".contains(c);
        if at < done || text[..at].ends_with(glued) {
            continue;
        }
        let rest = &text[at + 1..];
        let called = known.iter().find_map(|(name, id)| {
            let len = prefix_len(rest, name)?;
            let whole = !rest[len..].starts_with(|c: char| c.is_alphanumeric() || c == '_' || c == '-');
            whole.then_some((len, id))
        });
        if let Some((len, Some(id))) = called {
            out.push_str(&text[done..at]);
            out.push_str(&format!("<@{id}>"));
            done = at + 1 + len;
        }
    }
    out.push_str(&text[done..]);
    out
}

/// Lower case full and first names, longest first, with the id each one calls: none when several people share it.
fn callable_names(people: &[(String, String)]) -> Vec<(String, Option<&str>)> {
    let mut known = HashMap::from([(ALL_AGENTS.to_owned(), Some(ALL_AGENTS))]);
    for (id, name) in people {
        let full = name.to_lowercase();
        let first = full.split(' ').next().filter(|first| *first != full).map(str::to_owned);
        for name in std::iter::once(full).chain(first).filter(|name| !name.is_empty()) {
            known.entry(name).and_modify(|id| *id = None).or_insert(Some(id));
        }
    }
    let mut known: Vec<_> = known.into_iter().collect();
    known.sort_by_key(|(name, _)| std::cmp::Reverse(name.len()));
    known
}

/// Length of the start of `text` that reads `lower`, whatever its case.
fn prefix_len(text: &str, lower: &str) -> Option<usize> {
    let mut expected = lower.chars();
    for (i, c) in text.char_indices() {
        if expected.as_str().is_empty() {
            return Some(i);
        }
        if !c.to_lowercase().all(|c| expected.next() == Some(c)) {
            return None;
        }
    }
    expected.as_str().is_empty().then_some(text.len())
}

/// Stand for `<@` and `>` while markdown is parsed: private use characters, which it never reads as its own.
const OPEN: char = '\u{E000}';
const CLOSE: char = '\u{E001}';

/// Markdown as it reads: no marks, no escapes. Lists keep their markers, and blocks the blank lines between them.
pub fn plain(markdown: &str, names: &HashMap<String, String>) -> String {
    let source = replace_mentions(markdown, |id, out| {
        out.push(OPEN);
        out.push_str(id);
        out.push(CLOSE);
    });
    let mut page = Plain::new(&source);
    for (event, place) in Parser::new_ext(&source, Options::ENABLE_STRIKETHROUGH).into_offset_iter() {
        page.read(event, place);
    }

    let mut parts = page.out.split(OPEN);
    let mut out = parts.next().unwrap_or_default().to_owned();
    for part in parts {
        let (id, rest) = part.split_once(CLOSE).unwrap_or(("", part));
        if !id.is_empty() {
            out.push('@');
            out.push_str(name_of(id, names));
        }
        out.push_str(rest);
    }
    out
}

struct Plain<'a> {
    source: &'a str,
    out: String,
    /// One per open list item: the width of its marker, which indents its other lines.
    indents: Vec<usize>,
    /// One per open list: the number of its next item, or none for bullets.
    lists: Vec<Option<u64>>,
    /// Where the last thing read ends in the source.
    end: usize,
    /// Inside a block that holds text. A tight list item holds text without a paragraph around it.
    in_block: bool,
    /// Right after a marker: what comes next stays on its line.
    after_marker: bool,
    /// The image being read: length of `out` when it opened, and its address.
    image: Option<(usize, String)>,
}

impl<'a> Plain<'a> {
    fn new(source: &'a str) -> Self {
        Self {
            source,
            out: String::new(),
            indents: Vec::new(),
            lists: Vec::new(),
            end: 0,
            in_block: false,
            after_marker: false,
            image: None,
        }
    }

    fn read(&mut self, event: Event<'_>, place: Range<usize>) {
        match event {
            Event::Start(tag) => return self.open(tag, place.start),
            Event::End(tag) => self.close(tag),
            Event::SoftBreak | Event::HardBreak => self.out.push('\n'),
            Event::Rule => {
                self.start_block(place.start);
                self.write(self.source[place.clone()].trim_end());
                self.in_block = false;
            }
            Event::Text(s) | Event::Code(s) | Event::Html(s) | Event::InlineHtml(s) => {
                if !self.in_block {
                    self.start_block(place.start);
                }
                self.write(&s);
            }
            // Extensions that are not enabled.
            _ => {}
        }
        // Some blocks include the blank lines after them.
        self.end = self.end.max(place.start + self.source[place].trim_end().len());
    }

    fn open(&mut self, tag: Tag<'_>, start: usize) {
        match tag {
            Tag::Paragraph | Tag::Heading { .. } | Tag::CodeBlock(_) | Tag::HtmlBlock => self.start_block(start),
            Tag::List(first) => {
                self.lists.push(first);
                self.in_block = false;
            }
            Tag::Item => {
                self.start_block(start);
                let marker = match self.lists.last_mut() {
                    Some(Some(number)) => {
                        *number += 1;
                        format!("{}. ", *number - 1)
                    }
                    _ => "- ".to_owned(),
                };
                self.write(&marker);
                self.indents.push(marker.len());
                self.in_block = false;
                self.after_marker = true;
            }
            Tag::BlockQuote(_) => self.in_block = false,
            Tag::Image { dest_url, .. } => self.image = Some((self.out.len(), dest_url.into_string())),
            _ => {}
        }
    }

    fn close(&mut self, tag: TagEnd) {
        match tag {
            TagEnd::Paragraph | TagEnd::Heading(_) => self.in_block = false,
            TagEnd::CodeBlock | TagEnd::HtmlBlock => {
                self.out.truncate(self.out.trim_end_matches('\n').len());
                self.in_block = false;
            }
            TagEnd::Item => {
                self.indents.pop();
                self.in_block = false;
                self.after_marker = false;
            }
            TagEnd::List(_) => {
                self.lists.pop();
            }
            TagEnd::Image => {
                if let Some((_, address)) = self.image.take().filter(|(before, _)| *before == self.out.len()) {
                    self.write(&address);
                }
            }
            _ => {}
        }
    }

    /// Goes to a new line, keeping the blank lines of the source.
    fn start_block(&mut self, start: usize) {
        if !self.after_marker && !self.out.is_empty() {
            let lines = self.source.get(self.end..start).map_or(0, |gap| gap.matches('\n').count());
            self.out.extend(repeat_n('\n', lines.max(1)));
        }
        self.after_marker = false;
        self.in_block = true;
    }

    fn write(&mut self, text: &str) {
        for (i, line) in text.split('\n').enumerate() {
            if i > 0 {
                self.out.push('\n');
            }
            if !line.is_empty() {
                if self.out.ends_with('\n') {
                    self.out.extend(repeat_n(' ', self.indents.iter().sum()));
                }
                self.out.push_str(line);
            }
        }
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

    fn names() -> HashMap<String, String> {
        HashMap::from([("u1".to_owned(), "Ada *L*".to_owned())])
    }

    #[test]
    fn mentions_are_found_once_in_order() {
        assert_eq!(mention_ids("<@b> <@a_-1> `<@b>` <@> <@é> <@a b> <@open"), ["b", "a_-1"]);
        assert_eq!(readable_mentions("é<@u1>, <@agents> <@gone>", &names()), "é@Ada *L*, @Agents @unknown");
    }

    #[test]
    fn names_typed_by_hand_become_mentions() {
        let people = [("c", "Claude"), ("u1", "Noor Martin"), ("u2", "Léa Petit"), ("u3", "Léa Martin")]
            .map(|(id, name)| (id.to_owned(), name.to_owned()));
        let typed = |text| with_mentions(text, &people);
        assert_eq!(
            typed("@agents and @Claude, thoughts? @Noor Martin follows, @noor too."),
            "<@agents> and <@c>, thoughts? <@u1> follows, <@u1> too."
        );
        assert_eq!(typed("@Léa hesitates, @LÉA MARTIN does not"), "@Léa hesitates, <@u3> does not");
        assert_eq!(typed("noor@claude.fr, @claudette and <@claude>"), "noor@claude.fr, @claudette and <@claude>");
    }

    #[test]
    fn plain_reads_like_the_rendered_message() {
        let plain = |md: &str| plain(md, &names());
        assert_eq!(
            plain("See <https://a.fr/b_c> and 2 * 3 \\[note] ~x \\<script> &lt;@u1> \\*\\*x\\*\\*"),
            "See https://a.fr/b_c and 2 * 3 [note] ~x <script> <@u1> **x**"
        );
        assert_eq!(
            plain("<@u1> and **<@agents>**, **bold** _italic_ ~~gone~~ `a*b*` [the site](https://a.fr)"),
            "@Ada *L* and @Agents, bold italic gone a*b* the site"
        );
        assert_eq!(plain("![](a.png) ![alt *text*](b.png)"), "a.png alt text");
        assert_eq!(plain(""), "");
    }

    #[test]
    fn plain_keeps_lines_and_lists() {
        let plain = |md: &str| plain(md, &names());
        assert_eq!(
            plain("# Title\n\na\nb\n- one\n  - two\n- three\n\n3. x\n4. y\n\n> quote\n\n```ts\nconst a = 1;\n\nb\n```"),
            "Title\n\na\nb\n- one\n  - two\n- three\n\n3. x\n4. y\n\nquote\n\nconst a = 1;\n\nb"
        );
        assert_eq!(
            plain("- a\n  b\n\n  ```\n  c\n  d\n  ```\n- - e\n  - f\n- \n- g"),
            "- a\n  b\n\n  c\n  d\n- - e\n  - f\n- \n- g"
        );
        assert_eq!(plain("a\n\n---\n<div>\nb\n</div>\n\nc"), "a\n\n---\n<div>\nb\n</div>\n\nc");
    }

    #[test]
    fn fold_ignores_case_accents_and_typography() {
        assert_eq!(fold("Élève À L’ŒUVRE"), "eleve a l'oeuvre");
        assert_eq!(fold("ABC"), "abc");
        assert_eq!(fold("E\u{301}t"), "et");
    }
}
