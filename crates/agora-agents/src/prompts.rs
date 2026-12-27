//! What agents are told. Instructions are in English; agents answer in the workspace language.

use std::collections::HashMap;

use agora_types::*;

use crate::Ask;

/// Everything an agent may know about the discussion.
pub(crate) struct Scene {
    pub settings: Settings,
    pub problem: ProblemDetail,
    pub page_text: String,
    /// Main conversation, oldest first.
    pub conversation: Vec<Message>,
    /// Current thread when the question was asked in one.
    pub thread: Option<Thread>,
    pub names: HashMap<String, String>,
    /// Agents of the workspace, to say who is who.
    pub agents: Vec<Agent>,
    pub question: String,
    /// Who asked.
    pub asked_by: String,
}

pub(crate) struct Turn {
    pub round: u8,
    pub agent_id: String,
    pub text: String,
}

pub(crate) fn answer(_scene: &Scene, _agent: &Agent) -> Ask {
    todo!()
}

/// `turns` holds the previous rounds. Round 1 never sees the others; the middle rounds must disagree; the last one converges.
pub(crate) fn position(
    _scene: &Scene,
    _agent: &Agent,
    _team: &[Agent],
    _round: u8,
    _rounds: u8,
    _turns: &[Turn],
) -> Ask {
    todo!()
}

/// `mistake` is what was wrong with the previous attempt.
pub(crate) fn synthesis(
    _scene: &Scene,
    _agent: &Agent,
    _team: &[Agent],
    _turns: &[Turn],
    _mistake: Option<&str>,
) -> Ask {
    todo!()
}
