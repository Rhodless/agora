//! Reads the consensus out of whatever the synthesizer wrote.

use agora_types::{Agent, Consensus};

/// Finds the JSON even when it is wrapped in prose or fences, checks it, drops proposals nobody supports and votes
/// from agents who did not take part. The error says what is wrong, for the next attempt.
pub(crate) fn parse(_text: &str, _team: &[Agent]) -> Result<Consensus, String> {
    todo!()
}
