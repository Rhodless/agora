//! Reads a page out of what an agent writes, while it writes it: a few header lines, the page in markdown, then JSON
//! with the questions and the solutions.

use std::collections::HashMap;

use agora_store::text;
use agora_types::{DraftQuestion, SolutionPatch};
use serde_json::Value;

use crate::consensus::escape_line_breaks;

/// Some agents say what they are about to do first. The title is looked for within this many bytes.
const PREAMBLE: usize = 600;
const MAX_QUESTIONS: usize = 3;
const MAX_SOLUTIONS: usize = 3;

/// Whatever could be read. A part that is missing or broken is empty: it never costs the others.
#[derive(Debug, Default, PartialEq)]
pub(crate) struct Written {
    pub title: String,
    pub icon: String,
    /// As the agent wrote them: names, which may not exist.
    pub priority: String,
    pub tags: Vec<String>,
    pub markdown: String,
    pub questions: Vec<DraftQuestion>,
    pub solutions: Vec<SolutionPatch>,
}

/// `over`: nothing more will come. Until then, an end that may still turn out not to be the page is held back, so that
/// people never see it: `markdown` only grows.
pub(crate) fn read(text: &str, over: bool) -> Written {
    let mut page = Written::default();
    let body = header(text, over, &mut page);
    let (markdown, tail) = split_tail(body, over);
    page.markdown = without_filler(markdown, over || tail.is_some()).to_owned();
    for value in objects(tail.unwrap_or_default()) {
        sort(&value, &mut page);
    }
    page.questions.truncate(MAX_QUESTIONS);
    page.solutions.truncate(MAX_SOLUTIONS);
    page
}

/* ---------- Header ---------- */

/// Fills in the header and returns what follows it.
fn header<'a>(text: &'a str, over: bool, page: &mut Written) -> &'a str {
    let mut rest = match title_line(text) {
        Some(start) => &text[start..],
        None if over || text.len() > PREAMBLE => text,
        None => return "",
    };
    while let Some((line, after)) = first_line(rest, over) {
        let heading = line.strip_prefix("# ").map(plain);
        if let Some((key, value)) = field(line) {
            match key {
                "title" => page.title = plain(value),
                "icon" => page.icon = icon(value),
                "priority" => page.priority = plain(value),
                _ => page.tags = tags(value),
            }
        } else if let Some(heading) = heading.filter(|heading| page.title.is_empty() || *heading == page.title) {
            page.title = heading; // Written as a heading, or written twice.
        } else if !(is_rule(line) || page.title.is_empty() && line.starts_with("```")) {
            return rest;
        }
        rest = after;
    }
    ""
}

fn title_line(text: &str) -> Option<usize> {
    let is_title = |start: &usize| {
        let line = text[*start..].lines().next().unwrap_or_default();
        field(line).is_some_and(|(key, _)| key == "title")
    };
    line_starts(text).take_while(|start| *start < PREAMBLE).find(is_title)
}

/// `None` when the line may go on.
fn first_line(text: &str, over: bool) -> Option<(&str, &str)> {
    match text.split_once('\n') {
        None if over && !text.is_empty() => Some((text, "")),
        found => found,
    }
}

fn line_starts(text: &str) -> impl Iterator<Item = usize> {
    std::iter::once(0).chain(text.match_indices('\n').map(|(end, _)| end + 1))
}

/// `Title: …`, which agents also like to write `**Title:** …`.
fn field(line: &str) -> Option<(&'static str, &str)> {
    let (key, value) = line.split_once([':', '：'])?;
    let key = key.trim_matches(|c: char| c.is_whitespace() || "*#->_".contains(c));
    let key = ["title", "icon", "priority", "tags"].into_iter().find(|known| key.eq_ignore_ascii_case(known))?;
    Some((key, value.trim_start_matches(['*', '_']).trim()))
}

/// Blank, or a separator.
fn is_rule(line: &str) -> bool {
    line.trim().chars().all(|c| "-*_=".contains(c))
}

/// One emoji, or nothing.
fn icon(value: &str) -> String {
    let icon = value.split_whitespace().next().unwrap_or_default();
    let is_emoji = icon.chars().count() <= 10 && !icon.chars().any(|c| c.is_ascii() || c.is_alphabetic());
    if is_emoji { icon.to_owned() } else { String::new() }
}

fn tags(value: &str) -> Vec<String> {
    let tags = value.split([',', '，', '、', ';']);
    let tags = tags.map(|tag| tag.trim_matches(|c: char| c.is_whitespace() || "#\"'`[]*".contains(c)));
    tags.filter(|tag| !tag.is_empty() && tag.chars().count() <= 40).map(str::to_owned).collect()
}

/* ---------- Page ---------- */

/// Cuts where the JSON starts.
fn split_tail(body: &str, over: bool) -> (&str, Option<&str>) {
    for start in line_starts(body) {
        match opens_tail(&body[start..]) {
            Some(true) => return (&body[..start], Some(&body[start..])),
            Some(false) => {}
            // Cut in the middle of the opening, the JSON is lost, and the page is not.
            None if over && body[start..].trim().is_empty() => {}
            None => return (&body[..start], None),
        }
    }
    (body, None)
}

/// Whether the JSON starts here, in a fence or not. A page may hold a block of code in JSON: ours is known by its first
/// key. `None`: too early to say.
fn opens_tail(text: &str) -> Option<bool> {
    let text = if text.starts_with("```") {
        text.split_once('\n')?.1
    } else if "```".starts_with(text) {
        return None;
    } else {
        text
    };
    let text = text.trim_start();
    let Some(inside) = text.strip_prefix('{') else {
        return if text.is_empty() { None } else { Some(false) };
    };
    let inside = inside.trim_start();
    let keys = ["\"questions\"", "\"solutions\""];
    if keys.iter().any(|key| inside.starts_with(key)) {
        return Some(true);
    }
    if keys.iter().any(|key| key.starts_with(inside)) { None } else { Some(false) }
}

/// Without the separator, nor the heading of nothing, that agents put before the JSON.
fn without_filler(markdown: &str, over: bool) -> &str {
    let mut markdown = markdown.trim_end();
    loop {
        let start = markdown.rfind('\n').map_or(0, |end| end + 1);
        let last = &markdown[start..];
        if last.is_empty() || !(is_rule(last) || over && last.starts_with('#')) {
            return markdown;
        }
        markdown = markdown[..start].trim_end();
    }
}

/* ---------- Questions and solutions ---------- */

/// Every JSON object, those inside an object that is broken or cut included.
fn objects(text: &str) -> Vec<Value> {
    let json = escape_line_breaks(text);
    let (mut found, mut at) = (Vec::new(), 0);
    while let Some(next) = json[at..].find('{') {
        at += next;
        let mut stream = serde_json::Deserializer::from_str(&json[at..]).into_iter::<Value>();
        if let Some(Ok(value)) = stream.next() {
            found.push(value);
            at += stream.byte_offset();
        } else {
            at += 1;
        }
    }
    found
}

fn sort(value: &Value, page: &mut Written) {
    for list in ["questions", "solutions"] {
        value[list].as_array().into_iter().flatten().for_each(|item| sort(item, page));
    }
    if let Some(question) = short(&value["question"], 400) {
        let mut suggestions = shorts(&value["suggestions"], 4, 120);
        // They are shown as buttons.
        suggestions.iter_mut().for_each(|s| s.truncate(s.trim_end_matches(['.', '。']).len()));
        page.questions.push(DraftQuestion { question, suggestions });
    } else if let Some(title) = short(&value["title"], 200) {
        page.solutions.push(SolutionPatch {
            title: Some(plain(&title)),
            summary: short(&value["summary"], 2000),
            pros: Some(shorts(&value["pros"], 6, 400)),
            cons: Some(shorts(&value["cons"], 6, 400)),
            ..Default::default()
        });
    }
}

fn shorts(value: &Value, count: usize, max: usize) -> Vec<String> {
    value.as_array().into_iter().flatten().filter_map(|item| short(item, max)).take(count).collect()
}

fn short(value: &Value, max: usize) -> Option<String> {
    let text: String = value.as_str()?.trim().chars().take(max).collect();
    (!text.is_empty()).then_some(text)
}

/// For titles, shown as they are.
fn plain(markdown: &str) -> String {
    text::plain(markdown, &HashMap::new()).trim().chars().take(300).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const PAGE: &str =
        "## What happens\n\nDeploys take 40 minutes.\n\n```json\n{ \"retries\": 3 }\n```\n\n- [ ] Measure it";
    const TAIL: &str = r#"{ "questions": [{ "question": "Who deploys?", "suggestions": ["Anyone", "Two people"] }],
  "solutions": [{ "title": "**Cache** the build", "summary": "Keep it.", "pros": ["Fast"], "cons": [" "] }] }"#;

    fn whole() -> String {
        format!(
            "Title: Why are deploys slow?\nIcon: 🐢\nPriority: High\nTags: infra, #ci\n---\n{PAGE}\n\n```json\n{TAIL}\n```\n"
        )
    }

    #[test]
    fn a_page_is_read_whole() {
        let page = read(&whole(), true);
        assert_eq!((page.title.as_str(), page.icon.as_str()), ("Why are deploys slow?", "🐢"));
        assert_eq!((page.priority.as_str(), page.tags), ("High", vec!["infra".to_owned(), "ci".to_owned()]));
        assert_eq!(page.markdown, PAGE);
        assert_eq!(page.questions[0].suggestions, ["Anyone", "Two people"]);
        assert_eq!(page.solutions[0].title.as_deref(), Some("Cache the build"));
        assert_eq!(page.solutions[0].cons, Some(vec![]));
    }

    #[test]
    fn while_it_is_written_the_page_only_grows_and_never_shows_the_rest() {
        let whole = whole();
        let mut shown = String::new();
        for end in (0..whole.len()).filter(|end| whole.is_char_boundary(*end)) {
            let page = read(&whole[..end], false);
            assert!(page.markdown.starts_with(&shown), "{shown:?} then {:?}", page.markdown);
            assert!(PAGE.starts_with(&page.markdown), "{:?}", page.markdown);
            assert!(page.markdown.is_empty() || !page.title.is_empty(), "the title comes first");
            shown = page.markdown;
        }
        assert_eq!(shown, PAGE);
    }

    #[test]
    fn a_cut_or_broken_end_costs_neither_the_page_nor_what_is_before_it() {
        let whole = whole();
        let start = whole.find("```json\n{ \"questions").unwrap();
        for end in (start..whole.len()).filter(|end| whole.is_char_boundary(*end)) {
            assert_eq!(read(&whole[..end], true).markdown, PAGE);
        }
        let cut = read(whole.split_once("\"summary\"").unwrap().0, true);
        assert_eq!((cut.questions.len(), cut.solutions.len()), (1, 0));
        let comma = whole.replace("\"Fast\"]", "\"Fast\",]");
        assert_eq!(read(&comma, true).questions.len(), 1);
    }

    #[test]
    fn the_habits_of_agents_are_understood() {
        let title = |text: &str| {
            let page = read(text, true);
            (page.title, page.markdown)
        };
        let expected = ("Slow?".to_owned(), "## Facts\n\nSlow.".to_owned());
        for text in [
            "I will write the page now.\n\nTitle: Slow?\n---\n## Facts\n\nSlow.",
            "---\ntitle: Slow?\ntags:\n---\n\n# Slow?\n\n## Facts\n\nSlow.",
            "```\n**Title:** Slow?\n**Icon:** none\n\n## Facts\n\nSlow.\n\n---\n",
            "# Slow?\n\n## Facts\n\nSlow.\n\n## Questions\n\n{ \"questions\": [] }",
        ] {
            assert_eq!(title(text), expected, "{text}");
        }
        assert_eq!(title("Sorry, no."), (String::new(), "Sorry, no.".to_owned()));
        assert_eq!(read("Title: Slow?\nIcon: turtle\n", true).icon, "");
    }
}
