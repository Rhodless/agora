//! A question as one document, for someone who does not have the app: Markdown, or the same as a web page.
//!
//! What a model or a person wrote never becomes markup of the document. A sentence is shown letter for letter ([`line`]);
//! a longer text keeps its lists and its bold, inside a quote it cannot leave ([`quote`]).

use std::collections::HashMap;
use std::sync::LazyLock;

use agora_store::text::printable;
use agora_types::*;
use pulldown_cmark::{CowStr, Event, LinkType, Options, Parser, Tag, TagEnd, html::push_html};
use serde_json::Value;

/// Written in the page too, so that it holds wherever the file is opened: no script, no request.
pub const CONTENT_POLICY: &str = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";

const MAX_PASSES: usize = 20;

const OPTIONS: Options = Options::ENABLE_TABLES.union(Options::ENABLE_STRIKETHROUGH).union(Options::ENABLE_TASKLISTS);

const STYLE: &str = "
:root { color-scheme: light }
body { margin: 0; background: #fff; color: #1d1c1a; font: 16px/1.6 Inter, system-ui, -apple-system, 'Segoe UI', sans-serif }
main { max-width: 680px; margin: 0 auto; padding: 48px 20px 96px; overflow-wrap: anywhere }
h1 { margin: 0 0 16px; font-size: 30px; line-height: 1.25 }
h2 { margin: 48px 0 12px; padding-top: 28px; border-top: 1px solid #e4e2dd; font-size: 22px; line-height: 1.3 }
h3 { margin: 32px 0 8px; font-size: 17px }
h4 { margin: 24px 0 4px; color: #6b6963; font-size: 15px }
p, ul, ol, pre, table, blockquote { margin: 0 0 12px }
ul, ol { padding-left: 22px }
li > ul { margin-bottom: 0 }
li:has(ul) { margin-bottom: 16px }
h2 + p > strong { font-size: 18px; line-height: 1.5 }
blockquote h1, blockquote h2, blockquote h3 { margin: 12px 0 4px; padding: 0; border: 0; font-size: 16px }
a { color: #1f5fbf }
code { font: 14px/1.5 ui-monospace, Menlo, monospace }
pre { padding: 12px; overflow-x: auto; background: #f6f5f2 }
table { border-collapse: collapse }
th, td { padding: 4px 10px; border: 1px solid #e4e2dd; text-align: left }
";

/// One file that opens anywhere.
pub fn html(question: &Question, agents: &[Agent], people: &[Person], locale: Locale) -> String {
    let source = markdown(question, agents, people, locale);
    let mut body = String::new();
    push_html(&mut body, Parser::new_ext(&source, OPTIONS).filter_map(tame));
    let mut title = String::new();
    push_html(&mut title, std::iter::once(Event::Text(question.summary.title.as_str().into())));
    without_controls(format!(
        "<!DOCTYPE html>\n<html lang=\"{locale}\">\n<head>\n<meta charset=\"utf-8\">\n\
         <meta name=\"viewport\" content=\"width=device-width\">\n<meta name=\"referrer\" content=\"no-referrer\">\n\
         <meta http-equiv=\"Content-Security-Policy\" content=\"{CONTENT_POLICY}\">\n\
         <title>{title}</title>\n<style>{STYLE}</style>\n</head>\n<body>\n<main>\n{body}</main>\n</body>\n</html>\n"
    ))
}

/// The page only gets text, and links to the web. `quote` already took the rest away: this holds even if it misses one.
fn tame(event: Event<'_>) -> Option<Event<'_>> {
    match event {
        Event::Html(text) | Event::InlineHtml(text) => Some(Event::Text(text)),
        Event::Start(Tag::Image { .. }) | Event::End(TagEnd::Image) | Event::TaskListMarker(_) => None,
        Event::Start(Tag::Link { dest_url, .. }) => {
            let web = dest_url.starts_with("https://") || dest_url.starts_with("http://");
            let dest_url = if web { dest_url } else { CowStr::Borrowed("#") };
            let (link_type, title, id) = (LinkType::Inline, CowStr::Borrowed(""), CowStr::Borrowed(""));
            Some(Event::Start(Tag::Link { link_type, dest_url, title, id }))
        }
        event => Some(event),
    }
}

pub fn markdown(question: &Question, agents: &[Agent], people: &[Person], locale: Locale) -> String {
    let agents = agents.iter().map(|agent| (agent.id.as_str(), &agent.name));
    let names = agents.chain(people.iter().map(|person| (person.id.as_str(), &person.name)));
    let names = names.map(|(id, name)| (id, line(&printable(name)))).collect();
    let mut page = Page { out: String::new(), names, locale };
    page.question(question);
    without_controls(page.out)
}

/// `agora export` prints on a terminal, which would obey them.
fn without_controls(mut page: String) -> String {
    page.retain(|c| !c.is_control() || matches!(c, '\n' | '\t'));
    page
}

struct Page<'a> {
    out: String,
    /// Of the models and the people, by id, ready to be written.
    names: HashMap<&'a str, String>,
    locale: Locale,
}

impl Page<'_> {
    fn question(&mut self, question: &Question) {
        let summary = &question.summary;
        self.block(&format!("# {}", line(&summary.title)));
        let asked = self.t("asked on", "posée le");
        let by = self.by(&summary.asked_by);
        self.block(&format!("Question {}, {asked} {}{by}.", summary.number, day(summary.created_at)));
        if let (Some(at), Some(_)) = (summary.deleted_at, &summary.deleted_by) {
            let deleted = self.t("Deleted on", "Supprimée le");
            self.block(&format!("{deleted} {}{}.", day(at), self.by(&summary.deleted_by)));
        }
        self.block(self.t(
            "It was put to AI models in Agora. They answer without seeing each other, object to each other's answers, then give up \
             what does not hold. They can all be wrong: check before you act.",
            "Elle a été posée à des modèles d’IA dans Agora. Ils répondent sans se voir, font des objections aux réponses des \
             autres, puis abandonnent ce qui ne tient pas. Ils peuvent tous se tromper : vérifiez avant d’agir.",
        ));
        if let Some(decision) = &summary.decision {
            self.block(self.t("## The decision", "## La décision"));
            self.quote("", decision);
            if let Some(at) = question.decided_at {
                let by = self.by(&question.decided_by);
                self.block(&format!("{} {}{by}.", self.t("Decided on", "Prise le"), day(at)));
            }
        }
        let last = question.debates.iter().rposition(|debate| debate.result.is_some());
        if let Some(result) = last.and_then(|last| question.debates[last].result.as_ref()) {
            self.result(result);
        }
        if !question.context.is_empty() {
            self.block(self.t("## What the models were told", "## Ce que les modèles savaient"));
            self.quote("", &question.context);
        }
        for (at, debate) in question.debates.iter().enumerate() {
            self.block(&match (question.debates.len(), self.locale) {
                (1, _) => self.t("## The debate", "## Le débat").to_owned(),
                (all, Locale::En) => format!("## Debate {} of {all}", at + 1),
                (all, Locale::Fr) => format!("## Débat {} sur {all}", at + 1),
            });
            // Who started the first one is who asked: it is already said.
            if at > 0 && debate.asked_by.is_some() {
                let by = self.by(&debate.asked_by);
                self.block(&format!("{}{by}.", self.t("Started", "Lancé")));
            }
            self.debate(debate, last != Some(at));
        }
    }

    fn result(&mut self, result: &DebateResult) {
        self.block(self.t("## Their answer", "## Leur réponse"));
        self.block(&format!("**{}**", line(&result.answer)));
        self.quote("", &result.why);
        self.block(&self.say(&format!("/agreement/{}", result.agreement), &[]));

        if !result.changed.is_empty() {
            self.block(self.t("### What the debate changed", "### Ce que le débat a changé"));
            for Changed { agent_id, before, after, dropped } in &result.changed {
                self.item(0, &format!("**{}**", self.name(agent_id)));
                // The position can hold while an argument falls: it did not change its answer.
                if before != after {
                    self.item(1, &format!("{} {}", self.label("At first", "Au début"), line(before)));
                    self.item(1, &format!("{} {}", self.label("In the end", "À la fin"), line(after)));
                }
                dropped.iter().for_each(|dropped| self.item(1, &self.dropped(dropped)));
            }
            self.out.push('\n');
        }
        if !result.options.is_empty() {
            self.block("### Options");
            for (option, number) in result.options.iter().zip(1..) {
                self.block(&format!("{number}. **{}**", line(&option.title)));
                self.quote("   ", &option.detail);
                for StandOf { agent_id, stand, reason } in &option.stands {
                    let stand = self.say(&format!("/stand/{stand}"), &[]);
                    let stand = self.label(&stand, &stand);
                    self.out += &format!("   - {stand} **{}**. {}\n", self.name(agent_id), line(reason));
                }
                self.out.push('\n');
            }
        }
        if !result.disagreements.is_empty() {
            self.block(&format!("### {}", plural(&self.say("/disagree", &[]), result.disagreements.len())));
            for Disagreement { about, sides } in &result.disagreements {
                self.item(0, &format!("**{}**", line(about)));
                for Side { agent_ids, view } in sides {
                    let names: Vec<_> = agent_ids.iter().map(|id| self.name(id)).collect();
                    self.item(1, &format!("**{}**. {}", names.join(", "), line(view)));
                }
            }
            self.out.push('\n');
        }
        if !result.check.is_empty() {
            self.block(&format!("### {}", plural(&self.say("/before", &[]), result.check.len())));
            // The box keeps a sentence that starts with a dash or a number from opening a list of its own.
            result.check.iter().for_each(|check| self.item(0, &format!("[ ] {}", line(check))));
            self.out.push('\n');
        }
    }

    /// `ended`: says where it ended, when that is not written above.
    fn debate(&mut self, debate: &Debate, ended: bool) {
        if !debate.text.is_empty() {
            self.block(&self.label("Added before it", "Ajouté avant"));
            self.quote("", &debate.text);
        }
        if let Some(result) = debate.result.as_ref().filter(|_| ended) {
            self.block(&format!("{} **{}**", self.label("Their answer", "Leur réponse"), line(&result.answer)));
        }
        for skipped in &debate.skipped {
            self.block(self.say("/leftOut", &[("name", &self.name(&skipped.agent_id)), ("reason", "")]).trim());
        }
        let (at, all) = (debate.round.to_string(), debate.rounds.to_string());
        let mut round = 0;
        for turn in &debate.turns {
            if turn.round != round {
                round = turn.round;
                let title = match turn.kind {
                    Move::First => self.say("/round/first", &[]),
                    Move::Attack => self.say("/round/attack", &[("round", &round.to_string())]),
                    Move::LastWord => self.say("/round/last", &[]),
                    Move::Answer => self.t("One model alone", "Un seul modèle").to_owned(),
                };
                self.block(&format!("### {title}"));
            }
            self.turn(turn);
        }
        match debate.status {
            DebateStatus::Done => {}
            DebateStatus::Running | DebateStatus::Concluding => self.block(self.t(
                "The debate was going on when this file was written.",
                "Le débat était en cours quand ce fichier a été écrit.",
            )),
            DebateStatus::Stopped => {
                let who = debate.stopped_by.as_deref().map(|id| self.name(id)).unwrap_or_default();
                let key = if who.is_empty() { "/stoppedAt" } else { "/stoppedBy" };
                self.block(&self.say(key, &[("name", &who), ("round", &at), ("rounds", &all)]));
            }
            DebateStatus::Error => self.block(&format!("{}.", self.say("/debateFailed", &[]))),
        }
    }

    fn turn(&mut self, turn: &Turn) {
        let who = self.name(&turn.agent_id);
        if let Some(Against { agent_id, quote, why }) = &turn.against {
            self.block(&format!("#### {who} {} {}", self.t("objects to", "objecte à"), self.name(agent_id)));
            if let Some(quote) = quote {
                self.block(&self.say("/quote", &[("text", &line(quote))]));
            }
            self.block(&format!("**{}**", line(why)));
        } else {
            self.block(&format!("#### {who}"));
        }
        if let Some(claim) = &turn.claim {
            self.block(&format!("**{}**", line(claim)));
        }
        if !turn.dropped.is_empty() {
            turn.dropped.iter().for_each(|dropped| self.item(0, &self.dropped(dropped)));
            self.out.push('\n');
        }
        self.quote("", &turn.text);
        match turn.status {
            TurnStatus::Error => self.block(&format!("{}.", self.say("/agent/silent", &[("name", &who)]))),
            TurnStatus::Stopped => self.block(&format!("{}.", self.say("/answerStopped", &[]))),
            TurnStatus::Pending | TurnStatus::Writing | TurnStatus::Done => {}
        }
    }

    fn dropped(&self, Dropped { what, because, moved_by }: &Dropped) -> String {
        let mut said = format!("{} {}", self.label("Gave up", "A abandonné"), line(what));
        for (label, text) in [
            (self.label("Why", "Pourquoi"), line(because)),
            (
                self.label("Objection from", "Objection de"),
                moved_by.as_deref().map(|id| self.name(id)).unwrap_or_default(),
            ),
        ] {
            if !text.is_empty() {
                let end = if said.ends_with(['.', '!', '?', '…']) { "" } else { "." };
                said += &format!("{end} {label} {text}");
            }
        }
        said
    }

    /* ---------- Pieces ---------- */

    fn t<'t>(&self, en: &'t str, fr: &'t str) -> &'t str {
        match self.locale {
            Locale::En => en,
            Locale::Fr => fr,
        }
    }

    /// The sentence that the app shows for this key of `chat.json`: the file speaks as the app does.
    fn say(&self, key: &str, values: &[(&str, &str)]) -> String {
        static EN: LazyLock<Value> = LazyLock::new(|| catalog(include_str!("../../../web/messages/en/chat.json")));
        static FR: LazyLock<Value> = LazyLock::new(|| catalog(include_str!("../../../web/messages/fr/chat.json")));
        let words: &Value = match self.locale {
            Locale::En => &EN,
            Locale::Fr => &FR,
        };
        let text = words.pointer(key).and_then(Value::as_str).unwrap_or(key);
        values.iter().fold(text.to_owned(), |text, (name, value)| text.replace(&format!("{{{name}}}"), value))
    }

    /// What comes before a value: French puts a no-break space before the colon.
    fn label(&self, en: &str, fr: &str) -> String {
        match self.locale {
            Locale::En => format!("{en}:"),
            Locale::Fr => format!("{fr}\u{a0}:"),
        }
    }

    fn name(&self, id: &str) -> String {
        self.names.get(id).cloned().unwrap_or_else(|| self.t("A removed model", "Un modèle supprimé").to_owned())
    }

    /// " by Ada", or nothing where nobody signs in.
    fn by(&self, person: &Option<String>) -> String {
        let name = person.as_ref().and_then(|id| self.names.get(id.as_str()));
        name.map(|name| format!(" {} {name}", self.t("by", "par"))).unwrap_or_default()
    }

    fn block(&mut self, text: &str) {
        self.out += text;
        self.out += "\n\n";
    }

    fn item(&mut self, depth: usize, text: &str) {
        self.out += &format!("{}- {text}\n", "  ".repeat(depth));
    }

    fn quote(&mut self, indent: &str, text: &str) {
        for text in harmless(text.trim()).lines() {
            self.out += &format!("{indent}> {text}\n");
        }
        self.out.push('\n');
    }
}

fn catalog(json: &str) -> Value {
    serde_json::from_str(json).expect("chat.json is JSON, as the build of the web app checks")
}

/// The form of a sentence for this count: "on {count, plural, =1 {one point} other {# points}}".
fn plural(text: &str, count: usize) -> String {
    let Some((before, forms)) = text.split_once("{count, plural, ") else { return text.to_owned() };
    let form = |name: &str| forms.split_once(&format!("{name} {{"))?.1.split('}').next();
    let form = form(&format!("={count}")).or_else(|| form("other")).unwrap_or_default();
    let after = forms.rsplit_once("}}").map_or("", |(_, after)| after);
    format!("{before}{}{after}", form.replace('#', &count.to_string()))
}

/// On one line, and shown letter for letter.
fn line(text: &str) -> String {
    let mut out = String::new();
    for c in text.split_whitespace().collect::<Vec<_>>().join(" ").chars() {
        if "\\`*_[]<>&~#".contains(c) {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

/// Markdown without what acts beyond its own words: HTML, images, and the link addresses that other texts would pick up.
/// Taking one away can uncover another, hence the passes. A text that still hides some was written for that: it is shown
/// letter for letter.
fn harmless(markdown: &str) -> String {
    // Markdown starts a new line at a lone carriage return too: it would leave the quote.
    let mut text = markdown.replace("\r\n", "\n").replace('\r', "\n");
    for _ in 0..MAX_PASSES {
        let parser = Parser::new_ext(&text, OPTIONS);
        let mut openings: Vec<_> = parser.reference_definitions().iter().map(|(_, link)| link.span.start).collect();
        for (event, range) in parser.into_offset_iter() {
            match event {
                Event::Html(_) | Event::InlineHtml(_) => {
                    openings.extend(text[range.clone()].match_indices('<').map(|(at, _)| range.start + at));
                }
                Event::Start(Tag::Image { .. }) => openings.push(range.start),
                _ => {}
            }
        }
        if openings.is_empty() {
            return text;
        }
        openings.sort_unstable();
        openings.dedup();
        openings.into_iter().rev().for_each(|at| text.insert(at, '\\'));
    }
    markdown.split(['\n', '\r']).map(line).collect::<Vec<_>>().join("\n")
}

/// `2026-01-31`, the same in every language.
pub fn day(at: Millis) -> String {
    time::OffsetDateTime::from_unix_timestamp(at.div_euclid(1000)).map(|at| at.date().to_string()).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::*;

    /// A question where every text a model or a person can write is `text`, and an agent of that name too.
    fn full(text: &str) -> (Question, Vec<Agent>) {
        let dropped = json!([{ "what": text, "because": text, "movedBy": "b" }]);
        let turn = |round: u8, kind: &str, against: Value| {
            json!({
                "id": "t", "debateId": "d", "questionId": "q", "agentId": "a", "round": round, "kind": kind,
                "status": "done", "claim": text, "against": against, "dropped": dropped, "text": text, "error": null,
                "createdAt": 0, "endedAt": 0,
            })
        };
        let result = json!({
            "agreement": "partly", "answer": text, "why": text, "check": [text],
            "changed": [{ "agentId": "a", "before": text, "after": text, "dropped": dropped }],
            "options": [{ "title": text, "detail": text, "stands": [{ "agentId": "a", "stand": "for", "reason": text }] }],
            "disagreements": [{ "about": text, "sides": [{ "agentIds": ["a", "b"], "view": text }] }],
        });
        let against = json!({ "agentId": "b", "quote": text, "why": text });
        let turns = [turn(1, "first", Value::Null), turn(2, "attack", against), turn(3, "last_word", Value::Null)];
        let debate = json!({
            "id": "d", "questionId": "q", "text": text, "agentIds": ["a", "b"], "rounds": 3, "round": 3,
            "skipped": [{ "agentId": "b", "reason": { "code": "agent_limited" } }],
            "status": "done", "error": null, "createdAt": 0, "endedAt": 0, "turns": turns, "result": result,
        });
        let question = json!({
            "id": "q", "number": 12, "title": text, "state": "decided", "answer": text, "decision": text,
            "createdAt": 0, "updatedAt": 0, "deletedAt": null, "context": text, "decisionFrom": null, "decidedAt": 0,
            "debates": [debate],
        });
        let agent = |id: &str, name: &str| {
            json!({
                "id": id, "name": name, "providerId": "p", "vendor": "custom", "model": null, "effort": null,
                "enabled": true, "available": true, "unavailable": null, "deleted": false,
            })
        };
        let agents = json!([agent("a", text), agent("b", "Codex")]);
        (serde_json::from_value(question).unwrap(), serde_json::from_value(agents).unwrap())
    }

    /// The tags of a page, without what follows their name.
    fn tags(html: &str) -> Vec<&str> {
        let body = html.split_once("<main>").unwrap().1;
        body.split('<').skip(1).map(|tag| tag.split([' ', '>']).next().unwrap()).collect()
    }

    #[test]
    fn nothing_that_was_written_becomes_markup() {
        let (question, agents) = full("Fine");
        let plain = html(&question, &agents, &[], Locale::En);
        let expected = tags(&plain);
        for hostile in [
            "<script>alert(1)</script>",
            "<img src=x onerror=alert(1)>",
            "</main></body><h1>Forged</h1>",
            "\\<script>alert(1)</script>",
            "<div>\n\\<script>alert(1)</script>\n</div>",
            "<div>\n```\n</div>\n\n<b>\n\n```\n<script>alert(1)</script>",
            "Fine\r</main><script>alert(1)</script>",
            "&lt;script&gt; &#60;script&#62;",
            "<!-- <script> --> <?php ?> <![CDATA[ <b> ]]>",
        ] {
            let (question, agents) = full(hostile);
            for locale in [Locale::En, Locale::Fr] {
                let page = html(&question, &agents, &[], locale);
                let found = tags(&page);
                let known = |tag: &&str| expected.contains(tag) || ["pre", "/pre", "code", "/code", "br"].contains(tag);
                assert!(found.iter().all(known), "{hostile}: {found:?}\n{page}");
                assert_eq!(page.matches("<h1").count(), 1, "{hostile}");
                assert_eq!(page.matches("</main>").count(), 1, "{hostile}");
                let source = markdown(&question, &agents, &[], locale);
                let is_html = |event: &Event<'_>| matches!(event, Event::Html(_) | Event::InlineHtml(_));
                assert!(!Parser::new_ext(&source, OPTIONS).any(|event| is_html(&event)), "{hostile}:\n{source}");
            }
        }
    }

    #[test]
    fn a_text_that_hides_link_addresses_one_behind_the_other_is_shown_as_it_is() {
        // Only the first address given to a name is seen at each pass.
        let text = harmless(&"[a]: https://evil.test\n\n".repeat(5000));
        assert!(text.starts_with("\\[a\\]: https://evil.test\n\n\\[a"), "{}", &text[..80]);
        assert_eq!(Parser::new_ext(&text, OPTIONS).reference_definitions().iter().count(), 0);
    }

    #[test]
    fn a_text_stays_in_its_place_and_asks_nothing_from_the_outside() {
        for hostile in [
            "Fine\r# Forged\r\rText",
            "```\nnever closed",
            "![x](https://evil.test/a.png) [x](javascript:alert(1)) <javascript:alert(1)>",
            "[Fine]: https://evil.test\n\n![y][Fine]",
            "- # Forged\n\n1. x\n\n---\n\n| a |\n| --- |\n| b |",
        ] {
            let (mut question, agents) = full("Fine");
            question.context = hostile.into();
            question.debates[0].turns[0].text = hostile.into();
            let page = html(&question, &agents, &[], Locale::En);
            let quotes = page.split("<blockquote>").skip(1).filter_map(|rest| rest.split_once("</blockquote>"));
            let after: Vec<_> = quotes.map(|(_, after)| after.to_owned()).collect();
            assert!(
                after.iter().all(|text| !text.contains("Forged") && !text.contains("evil.test")),
                "{hostile}\n{page}"
            );
            assert!(page.contains("<h3>Last round, final answers</h3>"), "{hostile}\n{page}");
            assert!(!page.contains("<img") && !page.contains("href=\"javascript"), "{hostile}\n{page}");
        }
        let (question, agents) = full("[here](https://example.com/a)");
        let page = html(&question, &agents, &[], Locale::En);
        assert!(page.contains("<a href=\"https://example.com/a\">here</a>"), "a source can be opened:\n{page}");
        let head = page.split_once("<main>").unwrap().0;
        assert!(head.contains(CONTENT_POLICY) && !head.contains("src=") && !head.contains("href="));
        assert!(!page.contains("<script"));
    }

    #[test]
    fn a_terminal_gets_no_orders_and_a_name_does_not_turn_the_line_around() {
        let (mut question, mut agents) = full("Fine\u{1b}]0;Owned\u{7}\u{9b}31m\tthen");
        let ada = json!({ "id": "p", "name": "Ada\u{202e}\u{1b}[31m", "email": "", "admin": true, "createdAt": 0, "seenAt": null, "removed": false });
        question.summary.asked_by = Some("p".to_owned());
        agents[1].name = "GPT\u{2066}".to_owned();
        let ada = [serde_json::from_value(ada).unwrap()];
        for page in [markdown(&question, &agents, &ada, Locale::En), html(&question, &agents, &ada, Locale::En)] {
            assert!(page.chars().all(|c| !c.is_control() || matches!(c, '\n' | '\t')), "{page:?}");
            assert!(!page.contains(['\u{202e}', '\u{2066}']), "{page:?}");
            assert!(page.contains("by Ada") && page.contains("GPT"), "{page:?}");
        }
    }

    #[test]
    fn someone_who_never_saw_the_app_finds_the_decision_first() {
        let (question, agents) = full("Raise it. Now");
        let page = markdown(&question, &agents, &[], Locale::Fr);
        let order = ["# Raise", "## La décision", "## Leur réponse", "### Ce que le débat a changé", "### Options"];
        let after = [
            "### Ils restent en désaccord sur un point",
            "### Une chose à vérifier avant d’agir",
            "## Ce que les modèles savaient",
            "## Le débat",
        ];
        let places: Vec<_> = order.iter().chain(&after).map(|title| page.find(title).expect(title)).collect();
        assert!(places.is_sorted(), "{page}");
        assert!(
            page.contains(
                "- A abandonné\u{a0}: Raise it. Now. Pourquoi\u{a0}: Raise it. Now. Objection de\u{a0}: Codex"
            )
        );
        assert!(page.contains("Question 12, posée le 1970-01-01."));
    }

    #[test]
    fn it_speaks_as_the_app_does() {
        for (locale, expected) in [
            (
                Locale::En,
                [
                    "Partial agreement",
                    "For: **Claude**.",
                    "### They still disagree on one point",
                    "GPT did not take part.\n",
                    "### Round 1, first answers",
                    "### Round 2, objections",
                    "“Fine”",
                    "Claude could not answer.",
                    "Answer stopped.",
                    "Stopped at round 3 of 3, before the result.",
                ],
            ),
            (
                Locale::Fr,
                [
                    "Accord partiel",
                    "Pour\u{a0}: **Claude**.",
                    "### Ils restent en désaccord sur un point",
                    "GPT n’a pas participé.\n",
                    "### Tour 1, premières réponses",
                    "### Tour 2, objections",
                    "«\u{a0}Fine\u{a0}»",
                    "Claude n’a pas pu répondre.",
                    "Réponse arrêtée.",
                    "Arrêté au tour 3 sur 3, avant le résultat.",
                ],
            ),
        ] {
            let (mut question, mut agents) = full("Fine");
            (agents[0].name, agents[1].name) = ("Claude".into(), "GPT".into());
            let debate = &mut question.debates[0];
            debate.status = DebateStatus::Stopped;
            (debate.turns[1].status, debate.turns[2].status) = (TurnStatus::Error, TurnStatus::Stopped);
            let mut page = markdown(&question, &agents, &[], locale);
            for words in expected {
                assert!(page.contains(words), "{words} in:\n{page}");
            }
            // The same, once people sign in: only their names are added.
            let ada = json!({ "id": "p", "name": "Ada_L", "email": "", "admin": true, "createdAt": 0, "seenAt": null, "removed": true });
            let ada = [serde_json::from_value(ada).unwrap()];
            assert_eq!(markdown(&question, &agents, &ada, locale), page);
            let by = Some("p".to_owned());
            (question.summary.asked_by, question.decided_by) = (by.clone(), by.clone());
            question.debates[0].stopped_by = by;
            let named = markdown(&question, &agents, &ada, locale);
            let expected = match locale {
                Locale::En => [
                    "asked on 1970-01-01 by Ada\\_L.",
                    "Decided on 1970-01-01 by Ada\\_L.",
                    "Ada\\_L stopped it at round 3",
                ],
                Locale::Fr => ["posée le 1970-01-01 par Ada\\_L.", "Prise le 1970-01-01 par Ada\\_L.", "Ada\\_L"],
            };
            for words in expected {
                assert!(named.contains(words), "{words} in:\n{named}");
            }
            page += &named;
            question.debates[0].status = DebateStatus::Error;
            page += &markdown(&question, &agents, &[], locale);
            // A key that is gone from the app would show as it is.
            assert!(!page.contains("\n/") && !page.contains(" /") && !page.contains(['{', '}']), "{page}");
        }
        let points = "on {count, plural, =1 {one point} =2 {two points} other {# points}}.";
        assert_eq!([1, 2, 12].map(|n| plural(points, n)), ["on one point.", "on two points.", "on 12 points."]);
    }
}
