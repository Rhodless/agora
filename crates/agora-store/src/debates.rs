use agora_types::*;

use crate::{Result, Store};

pub struct NewDebate {
    pub problem_id: String,
    pub message_id: String,
    pub question: String,
    pub agent_ids: Vec<String>,
    pub skipped: Vec<SkippedAgent>,
    pub rounds: u8,
    pub synthesizer: Option<String>,
    pub started_by: String,
}

#[derive(Default)]
pub struct DebateChange {
    pub round: Option<u8>,
    pub status: Option<DebateStatus>,
    pub synthesizer: Option<String>,
    pub consensus: Option<Consensus>,
    pub error: Option<Note>,
}

impl Store {
    /// Creates the debate and links it to its card, already inserted.
    pub async fn create_debate(&self, _debate: NewDebate) -> Result<Debate> {
        todo!()
    }
    pub async fn debate(&self, _id: &str) -> Result<Option<Debate>> {
        todo!()
    }
    /// Broadcasts the card. A final status sets `ended_at`.
    pub async fn change_debate(&self, _id: &str, _change: DebateChange) -> Result<()> {
        todo!()
    }
    /// Debates of a problem still running, besides `except`; and whether one that overlapped it reached a consensus.
    pub async fn sibling_debates(&self, _debate_id: &str) -> Result<(usize, bool)> {
        todo!()
    }
    /// Adds a proposal to the page with the agents' votes. Adopting twice returns the same solution.
    pub async fn adopt_proposal(&self, _debate_id: &str, _index: usize) -> Result<Solution> {
        todo!()
    }
}
