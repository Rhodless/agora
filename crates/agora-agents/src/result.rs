//! Reads the result out of whatever its writer wrote, and works out what the debate changed.

use agora_types::*;
use serde::Deserialize;
use serde_json::Value;

use crate::headers::{plain, shortened, words};

/// How many `{` are tried before giving up on finding the answer.
const MAX_STARTS: usize = 40;
const MAX_OPTIONS: usize = 4;
const MAX_TITLE: usize = 90;
const MAX_CHECKS: usize = 3;

#[derive(Deserialize)]
struct Draft {
    agreement: Agreement,
    answer: String,
    why: String,
    options: Vec<DraftOption>,
    #[serde(default)]
    disagreements: Vec<DraftDisagreement>,
    #[serde(default)]
    check: Vec<String>,
}

#[derive(Deserialize)]
struct DraftOption {
    title: String,
    detail: String,
    stands: Vec<DraftStand>,
}

#[derive(Deserialize)]
struct DraftStand {
    name: String,
    stand: Stand,
    #[serde(default)]
    reason: String,
}

#[derive(Deserialize)]
struct DraftDisagreement {
    about: String,
    sides: Vec<DraftSide>,
}

#[derive(Deserialize)]
struct DraftSide {
    names: Vec<String>,
    view: String,
}

/// Finds the JSON even when it is wrapped in prose or fences, and checks it against `team`, the agents who spoke.
/// The error says what is wrong, for the next attempt.
pub(crate) fn parse(text: &str, team: &[Agent]) -> Result<DebateResult, String> {
    let found = find(text).ok_or("There is no readable JSON object with the key \"answer\".")?;
    let draft: Draft = serde_json::from_value(found).map_err(|e| e.to_string())?;
    let mut options = draft.options.into_iter().map(|o| option(o, team)).collect::<Result<Vec<_>, _>>()?;
    options.sort_by_key(|option| (team.len() - count(option, Stand::For), count(option, Stand::Against)));
    options.truncate(MAX_OPTIONS);
    // The others may have lost everyone on the way: the person sees who is against them, and why.
    let best = options.first().filter(|best| best.stands.iter().any(|s| s.stand != Stand::Against));
    let best = best.ok_or("\"options\" holds nothing that at least one agent is for.")?;
    Ok(DebateResult {
        agreement: agreement(draft.agreement, best, team),
        answer: filled("answer", &plain(&draft.answer))?,
        why: filled("why", &draft.why)?,
        changed: Vec::new(),
        options,
        disagreements: draft.disagreements.into_iter().filter_map(|d| disagreement(d, team)).collect(),
        check: draft.check.iter().map(|c| plain(c)).filter(|c| !c.is_empty()).take(MAX_CHECKS).collect(),
    })
}

fn option(draft: DraftOption, team: &[Agent]) -> Result<Opt, String> {
    let title = filled("title", &plain(&draft.title))?;
    let stands = team
        .iter()
        .map(|agent| {
            let said = draft.stands.iter().find(|s| same(&s.name, &agent.name));
            let said =
                said.ok_or_else(|| format!("Option \"{title}\": the stand of \"{}\" is missing.", agent.name))?;
            Ok(StandOf { agent_id: agent.id.clone(), stand: said.stand, reason: plain(&said.reason) })
        })
        .collect::<Result<_, String>>()?;
    Ok(Opt { title: shortened(&title, MAX_TITLE), detail: draft.detail.trim().to_owned(), stands })
}

/// A disagreement has two sides at least, and each side someone who took part.
fn disagreement(draft: DraftDisagreement, team: &[Agent]) -> Option<Disagreement> {
    let side = |side: DraftSide| {
        let on_it = team.iter().filter(|agent| side.names.iter().any(|name| same(name, &agent.name)));
        let agent_ids: Vec<_> = on_it.map(|agent| agent.id.clone()).collect();
        (!agent_ids.is_empty()).then(|| Side { agent_ids, view: plain(&side.view) })
    };
    let sides: Vec<_> = draft.sides.into_iter().filter_map(side).collect();
    (sides.len() > 1).then(|| Disagreement { about: plain(&draft.about), sides })
}

/// The word above the options never contradicts them: models agree only when all of them are for the first one.
fn agreement(said: Agreement, best: &Opt, team: &[Agent]) -> Agreement {
    match (said, count(best, Stand::For) == team.len()) {
        (Agreement::Agree, false) | (Agreement::Split, true) => Agreement::Partly,
        _ => said,
    }
}

fn count(option: &Opt, stand: Stand) -> usize {
    option.stands.iter().filter(|s| s.stand == stand).count()
}

fn same(a: &str, b: &str) -> bool {
    a.trim().to_lowercase() == b.trim().to_lowercase()
}

fn filled(field: &str, value: &str) -> Result<String, String> {
    let value = value.trim();
    if value.is_empty() { Err(format!("\"{field}\" is empty.")) } else { Ok(value.to_owned()) }
}

/// First JSON object with an answer. Prose may hold braces too, so every `{` is a candidate.
fn find(text: &str) -> Option<Value> {
    text.match_indices('{').take(MAX_STARTS).find_map(|(start, _)| {
        let json = escape_line_breaks(&text[start..]);
        let first = serde_json::Deserializer::from_str(&json).into_iter::<Value>().next()?.ok()?;
        first.get("answer").is_some().then_some(first)
    })
}

/// A raw line break inside a string is the most common mistake models make in JSON.
fn escape_line_breaks(json: &str) -> String {
    let mut out = String::with_capacity(json.len());
    let (mut in_string, mut escaped) = (false, false);
    for c in json.chars() {
        if in_string && c < ' ' {
            out.push_str(&format!("\\u{:04x}", u32::from(c)));
        } else {
            out.push(c);
        }
        if c == '"' && !escaped {
            in_string = !in_string;
        }
        escaped = in_string && c == '\\' && !escaped;
    }
    out
}

/// What each agent said first and says now, from the turns alone. An agent moved when it gave something up: the same
/// position in other words is not a change. Those who now say something else come first.
pub(crate) fn changed(team: &[Agent], turns: &[Turn]) -> Vec<Changed> {
    let of = |agent: &Agent, kind: Move| turns.iter().find(|turn| turn.agent_id == agent.id && turn.kind == kind);
    let moved = |agent: &Agent| {
        let last = of(agent, Move::LastWord).filter(|last| !last.dropped.is_empty())?;
        let (before, mut after) = (of(agent, Move::First)?.claim.clone()?, last.claim.clone()?);
        if words(&before) == words(&after) {
            after.clone_from(&before); // Copied with another comma, it is the same answer.
        }
        Some(Changed { agent_id: agent.id.clone(), before, after, dropped: last.dropped.clone() })
    };
    let mut changed: Vec<Changed> = team.iter().filter_map(moved).collect();
    changed.sort_by_key(|changed| changed.before == changed.after);
    changed
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::prompts::tests::agent;

    fn stand(agent: &str, stand: &str) -> Value {
        json!({ "name": agent, "stand": stand, "reason": "**It** pays" })
    }

    fn good() -> Value {
        json!({
            "agreement": "partly",
            "answer": "Raise the price of `new` clients.",
            "why": "It costs { nothing }.",
            "options": [
                { "title": "Wait", "detail": "A year.", "stands": [stand("Claude", "against"), stand("codex ", "unsure")] },
                { "title": "**Raise** it", "detail": "In March.", "stands": [stand("Codex", "unsure"), stand("Claude", "for"), stand("Gemini", "for")] },
            ],
            "disagreements": [
                { "about": "The date", "sides": [{ "names": ["claude"], "view": "March" }, { "names": ["Codex"], "view": "June" }] },
                { "about": "Nobody", "sides": [{ "names": ["Claude"], "view": "March" }, { "names": ["Gemini"], "view": "June" }] },
            ],
            "check": ["Read the contracts", " "],
        })
    }

    fn team() -> Vec<Agent> {
        vec![agent("a1", "Claude"), agent("a2", "Codex")]
    }

    fn read(json: &Value) -> DebateResult {
        parse(&json.to_string(), &team()).unwrap()
    }

    #[test]
    fn json_is_found_in_prose_fences_and_with_raw_line_breaks() {
        let json = serde_json::to_string_pretty(&good()).unwrap();
        for text in [
            json.clone(),
            format!("Here is {{the result}}:\n```json\n{json}\n```\nEnjoy."),
            json.replace("Raise the", "Raise\nthe"),
            json!({ "result": good() }).to_string(),
        ] {
            assert_eq!(parse(&text, &team()).unwrap().answer, "Raise the price of new clients.");
        }
    }

    #[test]
    fn options_come_with_one_stand_an_agent_and_the_best_first() {
        let DebateResult { why, options, disagreements, check, .. } = read(&good());
        assert_eq!(why, "It costs { nothing }.");
        assert_eq!(options.iter().map(|o| o.title.as_str()).collect::<Vec<_>>(), ["Raise it", "Wait"]);
        // In the order of the team. Gemini was not there.
        let stands: Vec<_> =
            options[0].stands.iter().map(|s| (s.agent_id.as_str(), s.stand, s.reason.as_str())).collect();
        assert_eq!(stands, [("a1", Stand::For, "It pays"), ("a2", Stand::Unsure, "It pays")]);
        assert_eq!(disagreements.len(), 1, "one side is not a disagreement");
        assert_eq!(disagreements[0].sides[0].agent_ids, ["a1"]);
        assert_eq!(check, ["Read the contracts"]);
    }

    #[test]
    fn an_option_everyone_is_against_is_kept_but_never_the_first() {
        let mut json = good();
        json["options"][0]["stands"] = json!([stand("Claude", "against"), stand("Codex", "against")]);
        assert_eq!(read(&json).options[1].title, "Wait");
        json["options"].as_array_mut().unwrap().pop();
        assert!(parse(&json.to_string(), &team()).unwrap_err().contains("options"));
    }

    #[test]
    fn the_agreement_never_contradicts_the_first_option() {
        let with = |said: &str, codex: &str| {
            let mut json = good();
            json["agreement"] = json!(said);
            json["options"][1]["stands"] = json!([stand("Claude", "for"), stand("Codex", codex)]);
            read(&json).agreement
        };
        assert_eq!([with("agree", "for"), with("agree", "unsure")], [Agreement::Agree, Agreement::Partly]);
        assert_eq!([with("split", "for"), with("split", "against")], [Agreement::Partly, Agreement::Split]);
    }

    #[test]
    fn the_same_answer_with_other_commas_is_the_same_answer() {
        let turn = |kind: &str, claim: &str| -> Turn {
            let dropped = json!([{ "what": "The date", "because": "Schools leave", "movedBy": null }]);
            serde_json::from_value(json!({
                "id": "t", "debateId": "d", "questionId": "q", "agentId": "a1", "round": 1, "kind": kind, "status": "done",
                "claim": claim, "against": null, "dropped": dropped, "text": "", "error": null, "createdAt": 0, "endedAt": 0,
            }))
            .unwrap()
        };
        let after = |last: &str| {
            let turns = [turn("first", "Raise it by 10 %, that’s all."), turn("last_word", last)];
            changed(&team(), &turns).remove(0).after
        };
        assert_eq!(after("raise it by 10% that's all"), "Raise it by 10 %, that’s all.");
        assert_eq!(after("Raise it by 20 %, that’s all."), "Raise it by 20 %, that’s all.");
    }

    #[test]
    fn the_error_tells_the_model_what_to_fix() {
        let error = |json: Value, team: &[Agent]| parse(&json.to_string(), team).unwrap_err();
        assert!(parse("I do not know.", &team()).unwrap_err().contains("no readable JSON"));
        assert!(error(good(), &[agent("a3", "Muse")]).contains("the stand of \"Muse\" is missing"));
        let with = |key: &str, value: Value| {
            let mut json = good();
            json[key] = value;
            error(json, &team())
        };
        assert!(with("agreement", json!("meh")).contains("partly"));
        assert!(with("options", json!([])).contains("options"));
        assert!(with("answer", json!(" ")).contains("answer"));
    }
}
