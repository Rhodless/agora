//! An agent writes the page of a problem, under everyone's eyes.

use agora_store::{DraftChange, Drafted, Error, Result, text};
use agora_types::*;

use crate::engine::public;
use crate::live::{Run, Seat, Sheet};
use crate::prompts::{self, Scene};
use crate::{AgentError, Engine};

mod read;

use read::Written;

/// Tags the agent may make up. The others are already used in the workspace.
const NEW_TAGS: usize = 2;
const MAX_TAGS: usize = 4;

/// What the agent writes from.
pub(crate) struct Brief {
    pub scene: Scene,
    /// The other problems, most recently changed first.
    pub others: Vec<ProblemSummary>,
    /// Chosen by a person: the agent keeps it. Empty when there is none.
    pub title: String,
    pub solutions: bool,
    /// Not empty: the page is there already, and is written again with these.
    pub answers: Vec<DraftAnswer>,
}

impl Engine {
    /// Has an agent write the page. Returns once the draft exists: the rest happens in the background.
    pub async fn draft(&self, problem_id: &str, user_id: &str, input: NewDraft) -> Result<Draft> {
        let agent = self.on_duty(&input.agent_id).await?;
        let run = self.run(problem_id, &self.closing).map_err(|_| Error::conflict("draft_running"))?;
        let seat = self.seat(user_id, 1)?;
        let draft = self.store.start_draft(problem_id, user_id, &input).await?;
        let (engine, id, started) = (self.clone(), problem_id.to_owned(), draft.clone());
        self.tasks.spawn(async move { engine.write_page(&id, &agent, started, input, run, seat).await });
        Ok(draft)
    }

    /// Stops the agent, which registers its work under the id of the problem. Once it is done, see
    /// [`agora_store::Store::dismiss_draft`].
    pub async fn close_draft(&self, problem_id: &str) -> Result<()> {
        match self.store.draft(problem_id).await? {
            Some(draft) if draft.status == DraftStatus::Writing => self.stop(problem_id),
            _ => self.store.dismiss_draft(problem_id).await?,
        }
        Ok(())
    }

    async fn write_page(&self, id: &str, agent: &Agent, draft: Draft, input: NewDraft, run: Run, seat: Seat) {
        let brief = match self.brief(id, &draft, input).await {
            Ok(brief) => brief,
            Err(e) => {
                let failed =
                    DraftChange { status: Some(DraftStatus::Error), error: Some(public(e)), ..Default::default() };
                return self.change(id, failed).await;
            }
        };
        let ask = prompts::page(&brief, agent);
        let sheet = PageSheet { problem_id: id, title: draft.title, markdown: String::new() };
        let (text, result) = self.listen(agent, &ask, &run, Sheet::Page(sheet)).await;
        // Given back before anyone can read that it is over, and ask again.
        drop((run, seat));
        let page = read::read(&text, true);
        let (status, error) = match result {
            Ok(_) if !is_page(&page) => (DraftStatus::Error, Some(Note::new("draft_unreadable"))),
            Ok(_) => match self.store.finish_draft(id, drafted(&page, &brief)).await {
                Ok(()) => return,
                Err(e) => (DraftStatus::Error, Some(public(e))),
            },
            Err(AgentError::Failed(note)) => (DraftStatus::Error, Some(note)),
            Err(AgentError::Stopped) => (DraftStatus::Stopped, None),
        };
        // What was written is kept, unless there is a page already: half of another one is of no use.
        let improving = !brief.answers.is_empty();
        let title = if brief.title.is_empty() { page.title } else { brief.title };
        let (title, text) = if improving { Default::default() } else { (title, page.markdown) };
        self.change(id, DraftChange { title: Some(title), text: Some(text), status: Some(status), error }).await;
        if improving
            && status == DraftStatus::Stopped
            && let Err(e) = self.store.dismiss_draft(id).await
        {
            tracing::error!(error = ?e, "cannot go back to the previous draft");
        }
    }

    async fn brief(&self, id: &str, draft: &Draft, input: NewDraft) -> Result<Brief> {
        let mut others = self.store.problems(&draft.started_by).await?;
        others.retain(|problem| problem.id != id);
        let mut answers = input.answers;
        answers.retain(|a| !a.answer.trim().is_empty());
        Ok(Brief {
            scene: Scene::of_draft(&self.store, id, draft).await?,
            others,
            title: draft.title.clone(),
            solutions: input.solutions,
            answers,
        })
    }

    /// Changes the draft, or stops the agent when it is over.
    async fn change(&self, id: &str, change: DraftChange) {
        match self.store.change_draft(id, change).await {
            Ok(true) => {}
            Ok(false) => self.stop(id),
            Err(e) => tracing::error!(error = ?e, "cannot write a draft"),
        }
    }
}

/// A page being written, as people see it: the header and the end of the answer never show.
pub(crate) struct PageSheet<'a> {
    problem_id: &'a str,
    title: String,
    markdown: String,
}

impl PageSheet<'_> {
    pub(crate) async fn show(&mut self, engine: &Engine, answer: &str, save: bool) {
        let page = read::read(answer, false);
        let titled = self.title.is_empty() && !page.title.is_empty();
        if titled {
            self.title = page.title;
        }
        let before = std::mem::replace(&mut self.markdown, page.markdown);
        match self.markdown.strip_prefix(&before) {
            Some("") if !save && !titled => {}
            Some(piece) if !save && !titled => {
                engine.store.emit(Event::DraftDelta { problem_id: self.problem_id.to_owned(), text: piece.to_owned() });
            }
            // A save tells the title and the whole text: that is how a title gets on screen without waiting.
            _ => {
                let (title, text) = (Some(self.title.clone()), Some(self.markdown.clone()));
                engine.change(self.problem_id, DraftChange { title, text, ..Default::default() }).await;
            }
        }
    }
}

/// An agent that refuses, or asks something back, writes neither a title nor a heading.
fn is_page(page: &Written) -> bool {
    !page.markdown.is_empty() && (!page.title.is_empty() || page.markdown.lines().any(|line| line.starts_with('#')))
}

/// The page in the terms of the workspace: its priorities, its tags, its problems.
fn drafted(page: &Written, brief: &Brief) -> Drafted {
    let title = [&brief.title, &page.title, &brief.scene.question].into_iter().find(|title| !title.is_empty());
    let same = |a: &str, b: &str| text::fold(a) == text::fold(b);
    let priority = brief.scene.labels.priorities.iter().find(|p| {
        let name = p.name.as_deref().unwrap_or_default();
        same(name, &page.priority) || same(&p.id, &page.priority)
    });
    let mut questions = page.questions.clone();
    questions.iter_mut().for_each(|q| q.question = with_links(&q.question, &brief.others));
    Drafted {
        title: title.and_then(|title| title.lines().next()).unwrap_or_default().chars().take(200).collect(),
        icon: page.icon.clone(),
        priority: priority.map(|p| p.id.clone()),
        tags: known_tags(&page.tags, &brief.others),
        markdown: page.markdown.clone(),
        questions,
        solutions: if brief.solutions { page.solutions.clone() } else { Vec::new() },
    }
}

/// Spelled as in the workspace. A few new ones are let in.
fn known_tags(tags: &[String], others: &[ProblemSummary]) -> Vec<String> {
    let mut new = 0;
    let spelled = tags.iter().filter_map(|tag| {
        let known = others.iter().flat_map(|p| &p.tags).find(|known| text::fold(known) == text::fold(tag));
        new += usize::from(known.is_none());
        known.or((new <= NEW_TAGS).then_some(tag)).cloned()
    });
    spelled.take(MAX_TAGS).collect()
}

/// `#12` becomes a link with the title of this problem. Agents never see an address: they cannot get one wrong.
fn with_links(question: &str, others: &[ProblemSummary]) -> String {
    let mut parts = question.split('#');
    let mut out = parts.next().unwrap_or_default().to_owned();
    for part in parts {
        let digits = part.find(|c: char| !c.is_ascii_digit()).unwrap_or(part.len());
        let (number, rest) = part.split_at(digits);
        match others.iter().find(|p| !p.title.is_empty() && p.number.to_string() == number) {
            Some(p) => {
                // One question mark is enough at the end of "Is it the same as Why are deploys slow?".
                let title =
                    if rest.trim_start().starts_with('?') { p.title.trim_end_matches(['?', ' ']) } else { &p.title };
                out.push_str(&format!("[{}](/p/{}){rest}", title.replace(['[', ']'], ""), p.id));
            }
            None => out.push_str(&format!("#{part}")),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use agora_store::Store;
    use serde_json::json;

    use super::*;

    #[tokio::test]
    async fn problems_are_cited_by_number_and_shown_by_title() {
        let store = Store::memory().unwrap();
        let patch = serde_json::from_value(json!({ "title": "Why are [CI] deploys slow?", "tags": ["Ops"] })).unwrap();
        let problem = store.create_problem("ana", patch).await.unwrap().summary;
        let (id, others) = (problem.id.clone(), [problem]);
        let linked = with_links("Is it #1 ? Or #7, #1, C# ?", &others);
        assert_eq!(
            linked,
            format!("Is it [Why are CI deploys slow](/p/{id}) ? Or #7, [Why are CI deploys slow?](/p/{id}), C# ?")
        );
        let tags = ["ops", "a", "b", "c", "OPS"].map(str::to_owned);
        assert_eq!(known_tags(&tags, &others), ["Ops", "a", "b", "Ops"], "two new ones at most");
    }
}
