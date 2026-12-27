//! Reads the consensus out of whatever the synthesizer wrote.

use std::collections::HashMap;

use agora_store::text;
use agora_types::{Agent, AgentVote, Consensus, Outcome, Proposal, VoteValue};
use serde::Deserialize;
use serde_json::Value;

/// How many `{` are tried before giving up on finding the answer.
const MAX_STARTS: usize = 40;

#[derive(Deserialize)]
struct Draft {
    outcome: Outcome,
    headline: String,
    text: String,
    #[serde(default)]
    disagreements: Vec<String>,
    proposals: Vec<DraftProposal>,
}

#[derive(Deserialize)]
struct DraftProposal {
    title: String,
    summary: String,
    #[serde(default)]
    pros: Vec<String>,
    #[serde(default)]
    cons: Vec<String>,
    compromise: Option<String>,
    votes: Vec<DraftVote>,
}

#[derive(Deserialize)]
struct DraftVote {
    agent: String,
    value: VoteValue,
    comment: Option<String>,
}

/// Finds the JSON even when it is wrapped in prose or fences, checks it, drops proposals nobody supports and votes
/// from agents who did not take part. The error says what is wrong, for the next attempt.
pub(crate) fn parse(text: &str, team: &[Agent]) -> Result<Consensus, String> {
    let found = find(text).ok_or("There is no readable JSON object with the key \"outcome\".")?;
    let draft: Draft = serde_json::from_value(found).map_err(|e| e.to_string())?;
    if !(1..=4).contains(&draft.proposals.len()) {
        return Err(format!("\"proposals\" holds {} items: 1 to 3 are expected.", draft.proposals.len()));
    }
    let mut proposals = draft.proposals.into_iter().map(|p| proposal(p, team)).collect::<Result<Vec<_>, _>>()?;
    proposals.retain(|p| p.votes.iter().any(|v| v.value != VoteValue::Reject));
    Ok(Consensus {
        outcome: draft.outcome,
        headline: plain(&filled("headline", &draft.headline)?),
        text: filled("text", &draft.text)?,
        disagreements: lines(draft.disagreements),
        proposals,
    })
}

fn proposal(draft: DraftProposal, team: &[Agent]) -> Result<Proposal, String> {
    let title = plain(&filled("title", &draft.title)?);
    let votes = team
        .iter()
        .map(|agent| {
            let vote = draft.votes.iter().find(|v| same(&v.agent, &agent.name));
            let missing = || format!("Proposal \"{title}\": the vote of \"{}\" is missing.", agent.name);
            let vote = vote.ok_or_else(missing)?;
            let comment = plain(vote.comment.as_deref().unwrap_or_default());
            Ok(AgentVote { agent_id: agent.id.clone(), value: vote.value, comment })
        })
        .collect::<Result<_, String>>()?;
    Ok(Proposal {
        title,
        summary: filled("summary", &draft.summary)?,
        pros: lines(draft.pros),
        cons: lines(draft.cons),
        compromise: draft.compromise.unwrap_or_default().trim().to_owned(),
        votes,
        adopted_id: None,
    })
}

fn same(a: &str, b: &str) -> bool {
    a.trim().to_lowercase() == b.trim().to_lowercase()
}

fn filled(field: &str, value: &str) -> Result<String, String> {
    let value = value.trim();
    if value.is_empty() { Err(format!("\"{field}\" is empty.")) } else { Ok(value.to_owned()) }
}

fn lines(items: Vec<String>) -> Vec<String> {
    items.into_iter().map(|item| item.trim().to_owned()).filter(|item| !item.is_empty()).collect()
}

/// For texts shown as they are: models like to put backticks and bold in them.
fn plain(markdown: &str) -> String {
    text::plain(markdown, &HashMap::new()).trim().to_owned()
}

/// First JSON object with an outcome. Prose may hold braces too, so every `{` is a candidate.
fn find(text: &str) -> Option<Value> {
    text.match_indices('{').take(MAX_STARTS).find_map(|(start, _)| {
        let json = escape_line_breaks(&text[start..]);
        let first = serde_json::Deserializer::from_str(&json).into_iter::<Value>().next()?.ok()?;
        first.get("outcome").is_some().then_some(first)
    })
}

/// A raw line break inside a string is the most common mistake models make in JSON.
pub(crate) fn escape_line_breaks(json: &str) -> String {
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

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::prompts::tests::agent;

    fn vote(agent: &str, value: &str) -> Value {
        json!({ "agent": agent, "value": value })
    }

    fn good() -> Value {
        json!({
            "outcome": "compromise",
            "headline": "Keep SQLite.",
            "text": "Agreed on { SQLite }.",
            "disagreements": ["Codex: wants Postgres", " "],
            "proposals": [{
                "title": "Keep SQLite", "summary": "One file.", "pros": ["simple"], "cons": [], "compromise": null,
                "votes": [vote("Claude", "approve"), vote("codex", "reserve"), vote("Gemini", "reject")],
            }],
        })
    }

    fn team() -> Vec<Agent> {
        vec![agent("a1", "Claude"), agent("a2", "Codex")]
    }

    #[test]
    fn json_is_found_in_prose_fences_and_with_raw_line_breaks() {
        let json = serde_json::to_string_pretty(&good()).unwrap();
        for text in [
            json.clone(),
            format!("Here is {{the consensus}}:\n```json\n{json}\n```\nEnjoy."),
            json.replace("Keep SQLite.", "Keep\nSQLite."),
            json!({ "consensus": good() }).to_string(),
        ] {
            let consensus = parse(&text, &team()).unwrap();
            assert_eq!(consensus.outcome, Outcome::Compromise);
            assert_eq!(consensus.disagreements, ["Codex: wants Postgres"]);
            // One vote per participant, in order. Gemini was not there.
            let votes: Vec<_> = consensus.proposals[0].votes.iter().map(|v| (v.agent_id.as_str(), v.value)).collect();
            assert_eq!(votes, [("a1", VoteValue::Approve), ("a2", VoteValue::Reserve)]);
        }
    }

    #[test]
    fn a_proposal_everyone_rejects_is_dropped() {
        let mut json = good();
        let mut rejected = json["proposals"][0].clone();
        rejected["votes"] = json!([vote("Claude", "reject"), vote("Codex", "reject")]);
        json["proposals"].as_array_mut().unwrap().push(rejected);
        assert_eq!(parse(&json.to_string(), &team()).unwrap().proposals.len(), 1);
    }

    #[test]
    fn titles_and_comments_lose_their_marks_but_the_text_keeps_them() {
        let mut json = good();
        json["headline"] = json!("Keep `VACUUM INTO`, **without** replication");
        json["text"] = json!("Keep `WAL`.");
        json["proposals"][0]["title"] = json!("**Keep** `SQLite`");
        json["proposals"][0]["votes"][0]["comment"] = json!("Yes, `WAL` *is enough*");
        let consensus = parse(&json.to_string(), &team()).unwrap();
        assert_eq!(consensus.headline, "Keep VACUUM INTO, without replication");
        assert_eq!(consensus.text, "Keep `WAL`.");
        assert_eq!(consensus.proposals[0].title, "Keep SQLite");
        assert_eq!(consensus.proposals[0].votes[0].comment, "Yes, WAL is enough");
    }

    #[test]
    fn the_error_tells_the_model_what_to_fix() {
        let error = |json: Value, team: &[Agent]| parse(&json.to_string(), team).unwrap_err();
        assert!(parse("I do not know.", &team()).unwrap_err().contains("no readable JSON"));
        assert!(error(good(), &[agent("a3", "Muse")]).contains("the vote of \"Muse\" is missing"));
        let with = |key: &str, value: Value| {
            let mut json = good();
            json[key] = value;
            error(json, &team())
        };
        assert!(with("outcome", json!("meh")).contains("agreement"));
        assert!(with("proposals", json!([])).contains("proposals"));
        assert!(with("headline", json!(" ")).contains("headline"));
    }
}
