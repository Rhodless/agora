//! Markdown to page: the TipTap document edited in the web app, and its plain text.

use pulldown_cmark::{CodeBlockKind, Event, Options, Parser, Tag, TagEnd, TextMergeStream};
use serde_json::{Value, json};

/// Blocks nested deeper join their parent: JSON readers, ours included, refuse documents over 128 levels.
const MAX_DEPTH: usize = 24;

/// Top-level blocks of the page written as `markdown`.
pub fn from_markdown(markdown: &str) -> Vec<Value> {
    let options = Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH | Options::ENABLE_TASKLISTS;
    let mut page = Builder { open: vec![Block::new("doc", Value::Null)], ..Builder::default() };
    for event in TextMergeStream::new(Parser::new_ext(markdown, options)) {
        page.read(event);
    }
    page.end_implicit();
    page.open.swap_remove(0).content
}

/// Plain text, one block per line, as the editor saves it.
pub fn plain_text(blocks: &[Value]) -> String {
    blocks.iter().map(node_text).collect::<Vec<_>>().join("\n")
}

fn node_text(node: &Value) -> String {
    if let Some(text) = node["text"].as_str() {
        return text.to_owned();
    }
    let content = node["content"].as_array().map_or(&[][..], Vec::as_slice);
    match node["type"].as_str() {
        Some("hardBreak") => "\n".to_owned(),
        Some("paragraph" | "heading" | "codeBlock") => content.iter().map(node_text).collect(),
        _ => plain_text(content),
    }
}

/// A block being written.
struct Block {
    kind: &'static str,
    attrs: Value,
    content: Vec<Value>,
    /// Paragraph the markdown does not mark, around the text of a tight list item.
    implicit: bool,
}

impl Block {
    fn new(kind: &'static str, attrs: Value) -> Self {
        Self { kind, attrs, content: Vec::new(), implicit: false }
    }

    fn holds_text(&self) -> bool {
        matches!(self.kind, "paragraph" | "heading" | "codeBlock")
    }

    fn finish(mut self) -> Value {
        match self.kind {
            // The editor wants a paragraph first in these.
            "listItem" | "blockquote" if self.content.first().is_none_or(|n| n["type"] != "paragraph") => {
                self.content.insert(0, json!({ "type": "paragraph" }));
            }
            "bulletList" | "orderedList" if self.content.iter().any(|item| item["attrs"]["checked"].is_boolean()) => {
                self.kind = "taskList";
                self.attrs = Value::Null;
                for item in &mut self.content {
                    item["type"] = "taskItem".into();
                    item["attrs"] = json!({ "checked": item["attrs"]["checked"] == true });
                }
            }
            _ => {}
        }
        let mut node = json!({ "type": self.kind });
        if !self.attrs.is_null() {
            node["attrs"] = self.attrs;
        }
        if !self.content.is_empty() {
            node["content"] = self.content.into();
        }
        node
    }
}

#[derive(Default)]
struct Builder {
    /// The document, then every block open inside it.
    open: Vec<Block>,
    /// Blocks past `MAX_DEPTH`, started but not opened.
    skipped: usize,
    /// One per open inline tag. `None`: a tag the page does not keep.
    marks: Vec<Option<Value>>,
    image: Option<String>,
}

impl Builder {
    fn read(&mut self, event: Event<'_>) {
        match event {
            Event::Start(tag) => self.start(tag),
            Event::End(tag) => self.end(tag),
            Event::Text(text) if self.top().kind == "codeBlock" => {
                let code = text.strip_suffix('\n').unwrap_or(&text);
                self.push_text(code, vec![]);
            }
            Event::Text(text) => self.text(&text),
            Event::Code(code) => self.push_text(&code, vec![json!({ "type": "code" })]),
            Event::Html(html) | Event::InlineHtml(html) => {
                self.push_text(&html.replace('\n', " "), self.current_marks())
            }
            Event::SoftBreak => self.push_text(" ", self.current_marks()),
            Event::HardBreak => self.push_inline(json!({ "type": "hardBreak" })),
            Event::Rule => {
                self.end_implicit();
                self.top().content.push(json!({ "type": "horizontalRule" }));
            }
            Event::TaskListMarker(checked) => {
                if let Some(item) = self.open.iter_mut().rfind(|b| b.kind == "listItem") {
                    item.attrs = json!({ "checked": checked });
                }
            }
            // Extensions that are not enabled.
            Event::FootnoteReference(_) | Event::InlineMath(_) | Event::DisplayMath(_) => {}
        }
    }

    fn start(&mut self, tag: Tag<'_>) {
        match tag {
            Tag::Paragraph | Tag::HtmlBlock | Tag::TableHead | Tag::TableRow => {
                self.start_block("paragraph", Value::Null)
            }
            Tag::Heading { level, .. } => self.start_block("heading", json!({ "level": (level as u8).min(3) })),
            Tag::BlockQuote(_) => self.start_block("blockquote", Value::Null),
            Tag::CodeBlock(kind) => {
                let language = match &kind {
                    CodeBlockKind::Fenced(info) => info.split_whitespace().next(),
                    CodeBlockKind::Indented => None,
                };
                self.start_block("codeBlock", json!({ "language": language }));
            }
            Tag::List(None) => self.start_block("bulletList", Value::Null),
            Tag::List(Some(start)) => self.start_block("orderedList", json!({ "start": start })),
            Tag::Item => self.start_block("listItem", Value::Null),
            Tag::Strong => self.marks.push(Some(json!({ "type": "bold" }))),
            Tag::Emphasis => self.marks.push(Some(json!({ "type": "italic" }))),
            Tag::Strikethrough => self.marks.push(Some(json!({ "type": "strike" }))),
            Tag::Link { dest_url, .. } => self.marks.push(is_safe(&dest_url).then(|| link(&dest_url))),
            // The editor has no image: its description stands for it.
            Tag::Image { dest_url, .. } => self.image = Some(dest_url.into_string()),
            _ => {}
        }
    }

    fn end(&mut self, tag: TagEnd) {
        match tag {
            TagEnd::Paragraph
            | TagEnd::HtmlBlock
            | TagEnd::Heading(_)
            | TagEnd::BlockQuote(_)
            | TagEnd::CodeBlock
            | TagEnd::List(_)
            | TagEnd::Item => self.end_block(),
            // The editor has no table either: a line per row.
            TagEnd::TableCell => self.push_inline(json!({ "type": "text", "text": " | " })),
            TagEnd::TableHead | TagEnd::TableRow => {
                self.top().content.pop();
                self.end_block();
            }
            TagEnd::Strong | TagEnd::Emphasis | TagEnd::Strikethrough | TagEnd::Link => {
                self.marks.pop();
            }
            TagEnd::Image => {
                if let Some(url) = self.image.take() {
                    self.push_text(&url, self.current_marks());
                }
            }
            _ => {}
        }
    }

    fn top(&mut self) -> &mut Block {
        self.open.last_mut().expect("the document stays open until the end")
    }

    fn start_block(&mut self, kind: &'static str, attrs: Value) {
        self.end_implicit();
        // An open list always takes its items.
        if self.open.len() < MAX_DEPTH || self.top().kind.ends_with("List") {
            self.open.push(Block::new(kind, attrs));
        } else {
            self.skipped += 1;
        }
    }

    fn end_block(&mut self) {
        self.end_implicit();
        if self.skipped > 0 {
            self.skipped -= 1;
        } else {
            self.close();
        }
    }

    fn end_implicit(&mut self) {
        if self.top().implicit {
            self.close();
        }
    }

    fn close(&mut self) {
        if let Some(block) = self.open.pop() {
            self.top().content.push(block.finish());
        }
    }

    /// The text of a page, with bare addresses turned into links as the editor does.
    fn text(&mut self, text: &str) {
        let marks = self.current_marks();
        if marks.iter().any(|m| m["type"] == "link") {
            return self.push_text(text, marks);
        }
        for word in text.split_inclusive(char::is_whitespace) {
            let url = word.trim_end_matches(|c: char| c.is_whitespace() || ".,;:!?)'\"".contains(c));
            if url.starts_with("https://") || url.starts_with("http://") {
                let mut linked = marks.clone();
                linked.push(link(url));
                self.push_text(url, linked);
                self.push_text(&word[url.len()..], marks.clone());
            } else {
                self.push_text(word, marks.clone());
            }
        }
    }

    fn current_marks(&self) -> Vec<Value> {
        let mut marks: Vec<Value> = Vec::new();
        for mark in self.marks.iter().flatten() {
            if marks.iter().all(|m| m["type"] != mark["type"]) {
                marks.push(mark.clone());
            }
        }
        marks
    }

    /// Adds to the previous text when it looks the same.
    fn push_text(&mut self, text: &str, marks: Vec<Value>) {
        if text.is_empty() {
            return;
        }
        self.image = None; // It has a description: the address is not needed.
        let mut node = json!({ "type": "text", "text": text });
        if !marks.is_empty() {
            node["marks"] = marks.into();
        }
        if let Some(last) = self.top().content.last_mut()
            && last["type"] == "text"
            && last.get("marks") == node.get("marks")
            && let Some(Value::String(before)) = last.get_mut("text")
        {
            before.push_str(text);
        } else {
            self.push_inline(node);
        }
    }

    fn push_inline(&mut self, node: Value) {
        if !self.top().holds_text() {
            self.open.push(Block { implicit: true, ..Block::new("paragraph", Value::Null) });
        }
        self.top().content.push(node);
    }
}

fn link(url: &str) -> Value {
    json!({ "type": "link", "attrs": { "href": url } })
}

/// Anything else, `javascript:` first, stays text.
fn is_safe(url: &str) -> bool {
    url.split_once(':')
        .is_some_and(|(scheme, _)| ["http", "https", "mailto"].iter().any(|s| scheme.eq_ignore_ascii_case(s)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn kinds(nodes: &[Value]) -> Vec<&str> {
        nodes.iter().filter_map(|n| n["type"].as_str()).collect()
    }

    #[test]
    fn blocks_become_what_the_editor_knows() {
        let page = from_markdown(
            "#### Finding\n\nA **fact** [here](https://example.org) and [there](javascript:alert(1)).\n\n\
             - [x] done\n- [ ] to do\n\n2. two\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n---\n\n```rust ignore\nlet a = 1;\n\nlet b;\n```",
        );
        assert_eq!(
            kinds(&page),
            [
                "heading",
                "paragraph",
                "taskList",
                "orderedList",
                "paragraph",
                "paragraph",
                "horizontalRule",
                "codeBlock"
            ]
        );
        assert_eq!(page[0]["attrs"]["level"], 3);
        assert_eq!(page[2]["content"][0]["attrs"]["checked"], true);
        assert_eq!(page[2]["content"][1]["attrs"]["checked"], false);
        assert_eq!(page[3]["attrs"]["start"], 2);
        assert_eq!(page[7]["attrs"]["language"], "rust");
        assert!(!json!(page).to_string().contains("javascript:"));
        assert_eq!(
            plain_text(&page),
            "Finding\nA fact here and there.\ndone\nto do\ntwo\na | b\n1 | 2\n\nlet a = 1;\n\nlet b;"
        );
    }

    #[test]
    fn list_items_and_quotes_start_with_a_paragraph() {
        let page = from_markdown("- one\n  - nested\n- # title\n\n> - quoted");
        let items = &page[0]["content"];
        assert_eq!(kinds(items[0]["content"].as_array().unwrap()), ["paragraph", "bulletList"]);
        assert_eq!(kinds(items[1]["content"].as_array().unwrap()), ["paragraph", "heading"]);
        assert_eq!(kinds(page[1]["content"].as_array().unwrap()), ["paragraph", "bulletList"]);
    }

    #[test]
    fn marks_nest_without_repeating() {
        let page = from_markdown("**a *b* __c__** ~~d~~ `e`  \nf");
        assert_eq!(
            page[0]["content"],
            json!([
                { "type": "text", "text": "a ", "marks": [{ "type": "bold" }] },
                { "type": "text", "text": "b", "marks": [{ "type": "bold" }, { "type": "italic" }] },
                { "type": "text", "text": " c", "marks": [{ "type": "bold" }] },
                { "type": "text", "text": " " },
                { "type": "text", "text": "d", "marks": [{ "type": "strike" }] },
                { "type": "text", "text": " " },
                { "type": "text", "text": "e", "marks": [{ "type": "code" }] },
                { "type": "hardBreak" },
                { "type": "text", "text": "f" },
            ])
        );
    }

    #[test]
    fn bare_addresses_are_links_and_images_are_words() {
        let page = from_markdown(
            "See https://example.org/a_b, ![a chart](https://example.org/c.png) ![](https://example.org/d.png)",
        );
        let content = page[0]["content"].as_array().unwrap();
        assert_eq!(content[1]["text"], "https://example.org/a_b");
        assert_eq!(content[1]["marks"][0]["attrs"]["href"], "https://example.org/a_b");
        assert_eq!(plain_text(&page), "See https://example.org/a_b, a chart https://example.org/d.png");
    }

    #[test]
    fn a_very_deep_page_can_still_be_read_back() {
        let page = json!(from_markdown(&format!("{} bottom", ">".repeat(5000))));
        let read: Value = serde_json::from_str(&page.to_string()).unwrap();
        assert!(plain_text(read.as_array().unwrap()).contains("bottom"));
        let lists: String = (0..60).map(|i| format!("{}- level {i}\n", "  ".repeat(i))).collect();
        assert!(serde_json::from_str::<Value>(&json!(from_markdown(&lists)).to_string()).is_ok());
    }
}
