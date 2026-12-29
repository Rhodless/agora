//! Reads a turn: the lines that open it (CLAIM, AGAINST, DROPPED), then the text for people.
//!
//! Models forget lines, decorate them or announce themselves first. A line that cannot be read stays in the text, and
//! nothing here can fail.

use agora_store::text::fold;
use agora_types::{Against, Agent, Dropped, Move, Turn};

const WORDS: [&str; 3] = ["CLAIM", "AGAINST", "DROPPED"];
const MAX_CLAIM: usize = 160;
/// "Let me check the current price." A model that searches says so before it begins.
const MAX_ASIDE: usize = 200;
/// Ways to write that a line has nothing to say, in the languages of the app.
const NOTHING: &[&str] =
    &["", "nothing", "none", "nobody", "no one", "n/a", "rien", "aucun", "aucune", "neant", "personne"];

/// What a turn says so far.
#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct Spoken {
    pub claim: Option<String>,
    pub against: Option<Against>,
    pub dropped: Vec<Dropped>,
    pub text: String,
}

impl Spoken {
    /// The words that were added since `before`. `None` when more than the end of the text changed.
    pub fn after<'a>(&'a self, before: &Self) -> Option<&'a str> {
        let same = (&self.claim, &self.against, &self.dropped) == (&before.claim, &before.against, &before.dropped);
        self.text.strip_prefix(&before.text).filter(|_| same)
    }
}

/// Where a turn is spoken: by whom, and after what.
pub(crate) struct Floor<'a> {
    pub kind: Move,
    pub speaker: &'a Agent,
    pub team: &'a [Agent],
    /// Whom it has to attack.
    pub rival: Option<&'a Agent>,
    /// Everything the speaker was shown.
    pub heard: &'a [Turn],
}

impl Floor<'_> {
    /// `raw` is all that was written so far, `whole` when nothing more comes.
    pub fn read(&self, raw: &str, whole: bool) -> Spoken {
        let mut spoken = Spoken::default();
        let mut aside = None;
        for line in raw.split_inclusive('\n') {
            let begun = !spoken.text.trim().is_empty();
            let Some((word, value)) = header(line, begun) else {
                if !whole && !line.ends_with('\n') && may_become_header(line) {
                    break;
                }
                spoken.text.push_str(line);
                continue;
            };
            if !whole && !line.ends_with('\n') {
                break;
            }
            if word != "DROPPED" && aside.is_none() {
                aside = Some(spoken.text.len());
            }
            if let Some(left) = self.take(word, value, &mut spoken) {
                spoken.text.push_str(&left);
                spoken.text.push('\n');
            }
        }
        if let Some((before, after)) = aside.map(|end| spoken.text.split_at(end))
            && is_aside(before)
            && !after.trim().is_empty()
        {
            spoken.text = after.to_owned();
        }
        spoken.text = spoken.text.trim().to_owned();
        spoken
    }

    /// Puts a header where it belongs, or gives back what must stay in the text.
    fn take(&self, word: &str, value: &str, spoken: &mut Spoken) -> Option<String> {
        match word {
            "CLAIM" if self.kind != Move::Attack && spoken.claim.is_none() => {
                let claim = plain(value);
                let short = shortened(&claim, MAX_CLAIM);
                let cut = short != claim;
                spoken.claim = Some(short).filter(|claim| !claim.is_empty());
                cut.then_some(claim)
            }
            "AGAINST" if self.kind == Move::Attack && spoken.against.is_none() => {
                spoken.against = self.against(value);
                spoken.against.is_none().then(|| value.to_owned())
            }
            "DROPPED" if self.kind == Move::LastWord => {
                let mut parts = value.splitn(3, '|').map(plain);
                let mut next = || parts.next().unwrap_or_default();
                let (what, because, who) = (next(), next(), next());
                if !is_nothing(&what) {
                    spoken.dropped.push(Dropped { what, because, moved_by: self.named(&who).map(|a| a.id.clone()) });
                }
                None
            }
            _ => Some(value.to_owned()),
        }
    }

    /// `name | "exact words" | why`
    fn against(&self, value: &str) -> Option<Against> {
        let parts: Vec<&str> = value.splitn(3, '|').map(str::trim).collect();
        let rival = self.named(parts[0]).or(self.rival)?;
        let (quote, why) = match &parts[1..] {
            [] => ("", value),
            [quote] if quote.starts_with(is_quote_mark) => (*quote, ""),
            [why] => ("", *why),
            [quote, why, ..] => (*quote, *why),
        };
        let quote = self.heard.iter().filter(|turn| turn.agent_id == rival.id).find_map(|turn| {
            let why = turn.against.as_ref().map(|against| against.why.as_str());
            [turn.claim.as_deref(), why, Some(&turn.text)].into_iter().flatten().find_map(|said| find(quote, said))
        });
        Some(Against { agent_id: rival.id.clone(), quote, why: plain(why) })
    }

    fn rivals(&self) -> impl Iterator<Item = &Agent> {
        self.team.iter().filter(|agent| agent.id != self.speaker.id)
    }

    /// The rival `said` names: in full, or else by a word that no other has, as in "GPT (round 1)" for "GPT Astra".
    fn named(&self, said: &str) -> Option<&Agent> {
        let said = words(&plain(said));
        let in_full = |agent: &&Agent| {
            let name = words(&agent.name);
            !name.is_empty() && said.windows(name.len()).any(|part| part == name)
        };
        let whole = self.rivals().filter(in_full).max_by_key(|agent| agent.name.len());
        whole.or_else(|| {
            let mut close = self.rivals().filter(|a| words(&a.name).iter().any(|word| said.contains(word)));
            close.next().filter(|_| close.next().is_none())
        })
    }
}

/// The word that opens a line, and what follows it. Once the text has begun, only in capitals: "Against: the price" is
/// then a sentence like another.
fn header(line: &str, begun: bool) -> Option<(&'static str, &str)> {
    let line = undressed(line);
    let word = WORDS.into_iter().find(|word| {
        let start = line.get(..word.len());
        start.is_some_and(|start| start == *word || !begun && start.eq_ignore_ascii_case(word))
    })?;
    let value = line[word.len()..].trim_start_matches(is_decoration).strip_prefix([':', '：'])?;
    Some((word, value.trim_matches(is_decoration)))
}

/// The start of a line that is still being written.
fn may_become_header(line: &str) -> bool {
    let line = undressed(line).trim_end_matches(is_decoration).to_ascii_uppercase();
    WORDS.iter().any(|word| word.starts_with(&line))
}

fn undressed(line: &str) -> &str {
    line.trim_start_matches(|c| c == '-' || is_decoration(c))
}

fn is_decoration(c: char) -> bool {
    c.is_whitespace() || "*#>`_".contains(c)
}

fn is_quote_mark(c: char) -> bool {
    "\"“”„«»".contains(c)
}

fn is_aside(text: &str) -> bool {
    text.trim().chars().count() <= MAX_ASIDE && !text.trim().contains('\n')
}

fn is_nothing(text: &str) -> bool {
    NOTHING.contains(&fold(text).trim_matches(|c: char| !c.is_alphanumeric()))
}

/// Without capitals, accents and punctuation.
pub(crate) fn words(text: &str) -> Vec<String> {
    fold(text).split(|c: char| !c.is_alphanumeric()).filter(|word| !word.is_empty()).map(str::to_owned).collect()
}

/// On one line and without marks: for sentences shown as they are. Models like to put bold, backticks and links in them.
pub(crate) fn plain(markdown: &str) -> String {
    let mut text = String::with_capacity(markdown.len());
    let mut rest = markdown;
    while let Some((before, after)) = rest.split_once("](") {
        let (Some(open), Some(close)) = (before.rfind('['), after.find(')')) else { break };
        text.push_str(&before[..open]);
        text.push_str(&before[open + 1..]);
        rest = &after[close + 1..];
    }
    text.push_str(rest);
    text.replace("**", "").replace('`', "").split_whitespace().collect::<Vec<_>>().join(" ")
}

/// At most `max` characters, cut between two words.
pub(crate) fn shortened(text: &str, max: usize) -> String {
    let Some((end, _)) = text.char_indices().nth(max) else { return text.to_owned() };
    let last = text[..end].char_indices().next_back().map_or(0, |(start, _)| start);
    let cut = text[..last].rfind(' ').unwrap_or(last);
    format!("{}…", text[..cut].trim_end_matches([',', ';', ':', ' ']))
}

/// The words of `said` that `quote` repeats, as they are there: spaces, quotation marks, capitals and links are not words.
/// Of a quote with an ellipsis, the longest part.
fn find(quote: &str, said: &str) -> Option<String> {
    let (quote, said) = (plain(quote), plain(said));
    let part = quote.split('…').flat_map(|part| part.split("...")).max_by_key(|part| part.len())?;
    let wanted: Vec<char> = letters(part).into_iter().map(|(_, c)| c).collect();
    let edge = |c: &char| !c.is_alphanumeric() && !"%€$£".contains(*c);
    let start = wanted.iter().position(|c| !edge(c))?;
    let end = wanted.iter().rposition(|c| !edge(c))? + 1;
    let (wanted, text) = (&wanted[start..end], letters(&said));
    let inside = |i: Option<usize>| i.and_then(|i| text.get(i)).is_some_and(|(_, c)| c.is_alphanumeric());
    let at = (0..(text.len() + 1).saturating_sub(wanted.len())).find(|&at| {
        let same = text[at..].iter().map(|(_, c)| c).zip(wanted).all(|(a, b)| a == b);
        same && !inside(at.checked_sub(1)) && !inside(Some(at + wanted.len()))
    })?;
    let last = text[at + wanted.len() - 1].0;
    let end = last + said[last..].chars().next().map_or(0, char::len_utf8);
    Some(said[text[at].0..end].to_owned())
}

/// The characters that count when two texts are compared, with their place.
fn letters(text: &str) -> Vec<(usize, char)> {
    let mut out: Vec<(usize, char)> = Vec::with_capacity(text.len());
    for (at, c) in text.char_indices() {
        let c = match c {
            '*' | '_' => continue,
            c if is_quote_mark(c) => continue,
            c if c.is_whitespace() => ' ',
            '’' | '‘' => '\'',
            '‐' | '‑' | '–' | '—' => '-',
            c => c.to_lowercase().next().unwrap_or(c),
        };
        if c != ' ' || out.last().is_none_or(|(_, last)| *last != ' ') {
            out.push((at, c));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use agora_types::TurnStatus;

    use super::*;
    use crate::prompts::tests::agent;

    fn turn(agent_id: &str, claim: &str, text: &str) -> Turn {
        Turn {
            id: String::new(),
            debate_id: String::new(),
            question_id: String::new(),
            agent_id: agent_id.into(),
            round: 1,
            kind: Move::First,
            status: TurnStatus::Done,
            claim: Some(claim.into()),
            against: None,
            dropped: vec![],
            text: text.into(),
            error: None,
            created_at: 0,
            ended_at: None,
        }
    }

    /// Claude speaks, after GPT and Muse.
    fn read(kind: Move, raw: &str, whole: bool) -> Spoken {
        let team = [agent("c", "Claude"), agent("g", "GPT Astra"), agent("m", "Muse")];
        let heard = [
            turn("c", "Wait a year.", "It costs nothing."),
            turn(
                "g",
                "Raise it by 10 %.",
                "Nobody leaves over [four **euros**](https://a.b/c) a month.\nThat’s “normal”.",
            ),
        ];
        Floor { kind, speaker: &team[0], team: &team, rival: None, heard: &heard }.read(raw, whole)
    }

    fn first(raw: &str) -> (Option<String>, String) {
        let Spoken { claim, text, .. } = read(Move::First, raw, true);
        (claim, text)
    }

    fn against(raw: &str) -> Option<(String, Option<String>, String)> {
        let against = read(Move::Attack, raw, true).against?;
        Some((against.agent_id, against.quote, against.why))
    }

    #[test]
    fn a_claim_is_read_however_it_is_dressed() {
        for raw in [
            "CLAIM: Raise it.\n\nIt pays.",
            "**CLAIM:** Raise it.\nIt pays.\n",
            "\n## Claim : **Raise it.**\n\n\nIt pays.",
            "Let me check the price first.\n\nCLAIM: Raise it.\n\nIt pays.",
            "It pays.\n\nCLAIM: Raise it.",
        ] {
            assert_eq!(first(raw), (Some("Raise it.".into()), "It pays.".into()), "{raw}");
        }
    }

    #[test]
    fn what_is_not_a_header_stays_in_the_text() {
        for raw in ["It pays.\nAgainst: the clients.", "Claims rise.", "claim that it pays", "AGAINST all odds."] {
            assert_eq!(first(raw), (None, raw.into()));
        }
        assert_eq!(
            first("AGAINST: Muse | is wrong\n\nIt pays.").1,
            "Muse | is wrong\n\nIt pays.",
            "not its turn to attack"
        );
        assert_eq!(first("CLAIM: A.\nCLAIM: B.\n\nC."), (Some("A.".into()), "B.\n\nC.".into()));
        assert_eq!(first(""), (None, String::new()));
        let long = "word ".repeat(60);
        let (claim, text) = first(&format!("CLAIM: {long}\n\nIt pays."));
        assert!(claim.is_some_and(|claim| claim.chars().count() <= 160 && claim.ends_with("word…")));
        assert_eq!(text, format!("{}\n\nIt pays.", long.trim()));
        let aside = "A whole paragraph. ".repeat(20);
        assert!(first(&format!("{aside}\n\nCLAIM: A.\n\nB.")).1.starts_with("A whole"), "too long to be an aside");
    }

    #[test]
    fn a_quote_is_kept_only_when_it_was_said_by_the_one_it_names() {
        let quote = |line: &str| against(line).unwrap().1;
        for (said, found) in [
            ("“nobody leaves over  four euros a month”", Some("Nobody leaves over four euros a month")),
            ("\"That's normal.\"", Some("That’s “normal")),
            ("« Raise it by 10\u{a0}% »", Some("Raise it by 10 %")),
            ("\"Nobody leaves… over four euros a month\"", Some("over four euros a month")),
            ("\"Nobody ever leaves over four euros\"", None),
            ("\"body leaves\"", None),
            ("\"It costs nothing\"", None),
            ("\"...\"", None),
        ] {
            assert_eq!(quote(&format!("AGAINST: GPT Astra | {said} | why")).as_deref(), found, "{said}");
        }
    }

    #[test]
    fn an_attack_says_whom_and_why_even_when_parts_are_missing() {
        let line = "AGAINST: **GPT** (round 1) | \"four euros\" | Schools pay by the year.\n\nThey do.";
        let whole = ("g".to_owned(), Some("four euros".to_owned()), "Schools pay by the year.".to_owned());
        assert_eq!(against(line), Some(whole));
        assert_eq!(against("AGAINST: Muse | It is slow."), Some(("m".into(), None, "It is slow.".into())));
        assert_eq!(against("AGAINST: GPT Astra | \"four euros\"").unwrap().2, "");
        let nobody = read(Move::Attack, "AGAINST: everyone | it is wrong\n\nBecause.", true);
        assert_eq!((nobody.against, nobody.text.as_str()), (None, "everyone | it is wrong\n\nBecause."));
        let piped = against("AGAINST: GPT Astra | \"four euros\" | It is a guess | or a hope.").unwrap();
        assert_eq!(piped.2, "It is a guess | or a hope.", "nothing is lost");
        assert_eq!(against("AGAINST: A museum pays less."), None, "Muse has nothing to do with it");
        let claim = read(Move::Attack, "CLAIM: Raise it.\n\nBecause.", true);
        assert_eq!((claim.claim, claim.text.as_str()), (None, "Raise it.\n\nBecause."));
    }

    #[test]
    fn what_was_dropped_says_who_did_it() {
        let raw = "CLAIM: Wait.\nDROPPED: the 10 % | schools leave | Muse\n- DROPPED: the date\nDROPPED: rien | | personne\n\nStill.\nDROPPED: a doubt | it was mine | nobody";
        let Spoken { claim, dropped, text, .. } = read(Move::LastWord, raw, true);
        let dropped: Vec<_> =
            dropped.iter().map(|d| (d.what.as_str(), d.because.as_str(), d.moved_by.as_deref())).collect();
        assert_eq!((claim.as_deref(), text.as_str()), (Some("Wait."), "Still."));
        assert_eq!(
            dropped,
            [("the 10 %", "schools leave", Some("m")), ("the date", "", None), ("a doubt", "it was mine", None)]
        );
    }

    #[test]
    fn nothing_dropped_is_not_a_change() {
        for nothing in ["(none)", "None.", "“nothing”", "<none>", "aucune", "Néant", "—"] {
            let raw = format!("CLAIM: Wait.\nDROPPED: {nothing} | | nobody\n\nStill.");
            assert_eq!(read(Move::LastWord, &raw, true).dropped, [], "{nothing}");
        }
    }

    #[test]
    fn while_it_is_written_the_text_only_grows_and_never_shows_a_header() {
        let raw = "**CLAIM:** Wait à year.\nDROPPED: the 10 % | schools leave | Muse\n\nA claim is a claim.\n\n*Almost* done.\nDROPPED: a | b | nobody\nEnd.";
        let mut shown = Spoken::default();
        for (end, _) in raw.char_indices() {
            let spoken = read(Move::LastWord, &raw[..end], false);
            assert!(spoken.text.starts_with(&shown.text), "{:?} after {:?}", spoken.text, shown.text);
            assert!(!spoken.text.contains("CLAIM") && !spoken.text.contains("DROP"), "{:?}", spoken.text);
            shown = spoken;
        }
        let end = read(Move::LastWord, raw, true);
        assert_eq!(end.text, "A claim is a claim.\n\n*Almost* done.\nEnd.");
        assert_eq!((shown.claim, shown.dropped.len()), (end.claim, 2));
    }

    #[test]
    fn a_long_sentence_is_cut_between_words() {
        assert_eq!(shortened("one two, three", 14), "one two, three");
        assert_eq!(shortened("one two, three", 10), "one two…");
        assert_eq!(shortened("éééééé", 4), "ééé…");
        assert_eq!(
            plain("See\n[the `law`](https://a.b) and [x](<https://c.d>), or [1](2"),
            "See the law and x, or [1](2"
        );
    }
}
