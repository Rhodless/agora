use agora_types::*;

use crate::{Result, Store};

impl Store {
    pub async fn problems(&self, _user_id: &str) -> Result<Vec<ProblemSummary>> {
        todo!()
    }
    /// `problem_not_found` when it does not exist or is archived.
    pub async fn problem(&self, _id: &str, _user_id: &str) -> Result<ProblemDetail> {
        todo!()
    }
    pub async fn problem_by_number(&self, _number: i64, _user_id: &str) -> Result<ProblemDetail> {
        todo!()
    }
    /// Plain text of the page, for prompts.
    pub async fn problem_text(&self, _id: &str) -> Result<String> {
        todo!()
    }
    pub async fn create_problem(&self, _user_id: &str, _input: ProblemPatch) -> Result<ProblemDetail> {
        todo!()
    }
    pub async fn patch_problem(&self, _id: &str, _user_id: &str, _patch: ProblemPatch) -> Result<ProblemDetail> {
        todo!()
    }
    pub async fn save_body(&self, _id: &str, _update: BodyUpdate) -> Result<BodySaved> {
        todo!()
    }
    /// Leaves the lists; nothing is erased. Only its author or an admin.
    pub async fn archive_problem(&self, _id: &str, _user: &User) -> Result<()> {
        todo!()
    }
    pub async fn restore_problem(&self, _id: &str, _user: &User) -> Result<ProblemDetail> {
        todo!()
    }
    pub async fn set_favorite(&self, _id: &str, _user_id: &str, _on: bool) -> Result<()> {
        todo!()
    }
    /// Marks the conversation as read, with the notifications it explains.
    pub async fn mark_read(&self, _id: &str, _user_id: &str) -> Result<()> {
        todo!()
    }
    /// Moves the status only if it is currently one of `from`.
    pub async fn move_status(&self, _id: &str, _from: &[ProblemStatus], _to: ProblemStatus) -> Result<()> {
        todo!()
    }
}
