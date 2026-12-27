use agora_types::*;

use crate::{Result, Store};

impl Store {
    pub async fn solution(&self, _id: &str) -> Result<Solution> {
        todo!()
    }
    /// Choosing a solution decides the problem.
    pub async fn create_solution(&self, _problem_id: &str, _author: Actor, _input: SolutionPatch) -> Result<Solution> {
        todo!()
    }
    pub async fn patch_solution(&self, _id: &str, _patch: SolutionPatch) -> Result<Solution> {
        todo!()
    }
    pub async fn delete_solution(&self, _id: &str, _user: &User) -> Result<()> {
        todo!()
    }
    pub async fn vote(&self, _solution_id: &str, _user_id: &str, _vote: VoteInput) -> Result<()> {
        todo!()
    }
}
