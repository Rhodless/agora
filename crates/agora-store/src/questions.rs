use agora_types::*;
use rusqlite::{Connection, OptionalExtension, Row, Transaction, params};

use crate::text::{fold, limited};
use crate::{Error, Result, Store, debates, new_id, now, row};

const MAX_TITLE: usize = 300;
const MAX_CONTEXT: usize = 24_000;
/// What a person adds to a debate, or decides in their own words.
pub(crate) const MAX_TEXT: usize = 8000;

/// Every function takes the id of a question or its number, as its address does.
impl Store {
    /// The last changed first, or the deleted ones, the last deleted first.
    pub async fn questions(&self, deleted: bool) -> Result<Vec<QuestionSummary>> {
        self.read(move |tx| {
            let mut query = tx.prepare_cached(&format!(
                "{SUMMARY} WHERE (deleted_at IS NOT NULL) = ? ORDER BY coalesce(deleted_at, updated_at) DESC, number DESC"
            ))?;
            Ok(query.query_map([deleted], summary)?.collect::<rusqlite::Result<_>>()?)
        })
        .await
    }

    /// Questions that hold every word, ignoring case and accents: in the title first, then in the context, what was added,
    /// the turns, the results or the decision.
    pub async fn search(&self, words: &str) -> Result<Vec<QuestionSummary>> {
        let words: Vec<String> = fold(words).split_whitespace().map(str::to_owned).collect();
        // ponytail: reads everything each time, a tenth of a second for ten million characters. An FTS5 index would miss
        // parts of words.
        self.read(move |tx| {
            let mut query = tx
                .prepare_cached(&format!("{SUMMARY} WHERE deleted_at IS NULL ORDER BY updated_at DESC, number DESC"))?;
            let mut texts = tx.prepare_cached(TEXTS)?;
            let holds = |text: &str| {
                let text = fold(text);
                words.iter().all(|word| text.contains(word))
            };
            let (mut by_title, mut others) = (Vec::new(), Vec::new());
            for question in query.query_map([], summary)? {
                let question = question?;
                if holds(&question.title) {
                    by_title.push(question);
                } else if holds(&texts.query_row([&question.id], |r| r.get::<_, String>(0))?) {
                    others.push(question);
                }
            }
            by_title.append(&mut others);
            Ok(by_title)
        })
        .await
    }

    pub async fn question(&self, id: &str) -> Result<Question> {
        let id = id.to_owned();
        self.read(move |tx| load(tx, &id)).await
    }

    pub async fn create_question(&self, title: &str, context: &str) -> Result<Question> {
        let (title, context) = (clean_title(title)?, clean_context(context)?);
        self.write(move |tx, events| {
            let id = new_id();
            tx.execute(
                "INSERT INTO questions (id, title, context, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)",
                params![id, title, context, now()],
            )?;
            announce(tx, events, &id)?;
            load(tx, &id)
        })
        .await
    }

    pub async fn change_question(&self, id: &str, patch: QuestionPatch) -> Result<Question> {
        let title = patch.title.as_deref().map(clean_title).transpose()?;
        let context = patch.context.as_deref().map(clean_context).transpose()?;
        self.change(id, move |tx, id| {
            let sql = "UPDATE questions SET title = coalesce(?, title), context = coalesce(?, context) WHERE id = ?";
            tx.execute(sql, params![title, context, id])?;
            Ok(())
        })
        .await
    }

    /// Leaves the list. Nothing is erased, and a debate that runs goes on.
    pub async fn delete_question(&self, id: &str) -> Result<()> {
        let id = id.to_owned();
        self.write(move |tx, events| {
            let (id, _) = find(tx, &id)?;
            tx.execute("UPDATE questions SET deleted_at = coalesce(deleted_at, ?) WHERE id = ?", params![now(), id])?;
            announce(tx, events, &id)
        })
        .await
    }

    pub async fn restore_question(&self, id: &str) -> Result<Question> {
        let id = id.to_owned();
        self.write(move |tx, events| {
            let (id, _) = find(tx, &id)?;
            tx.execute("UPDATE questions SET deleted_at = NULL WHERE id = ?", [&id])?;
            announce(tx, events, &id)?;
            load(tx, &id)
        })
        .await
    }

    /// Erases a deleted question with its debates, for good.
    pub async fn forget_question(&self, id: &str) -> Result<()> {
        let id = id.to_owned();
        self.write(move |tx, events| {
            let (id, deleted) = find(tx, &id)?;
            if !deleted {
                return Err(Error::conflict("question_not_deleted"));
            }
            tx.execute("DELETE FROM questions WHERE id = ?", [&id])?;
            events.push(Event::Gone { id });
            Ok(())
        })
        .await
    }

    /// Replaces the decision before, if any. An option chosen without a word is a decision in the words of the option.
    pub async fn decide(&self, id: &str, input: DecisionInput) -> Result<Question> {
        self.change(id, move |tx, id| {
            let option = input.choice.as_ref().map(|choice| title_of(tx, id, choice)).transpose()?;
            let text = Some(input.text.trim().to_owned()).filter(|text| !text.is_empty()).or(option);
            let text = limited(&text.ok_or_else(|| Error::invalid("decision_required"))?, MAX_TEXT, "text_too_long")?;
            tx.execute(
                "UPDATE questions SET decision = ?, decision_from = ?, decided_at = ? WHERE id = ?",
                params![text, input.choice.as_ref().map(row::to_json), now(), id],
            )?;
            Ok(())
        })
        .await
    }

    pub async fn undecide(&self, id: &str) -> Result<Question> {
        self.change(id, |tx, id| {
            let sql = "UPDATE questions SET decision = NULL, decision_from = NULL, decided_at = NULL WHERE id = ?";
            tx.execute(sql, [id])?;
            Ok(())
        })
        .await
    }

    /// Changes a question that is not deleted, dates the change and announces it.
    async fn change<F>(&self, id: &str, f: F) -> Result<Question>
    where
        F: FnOnce(&Transaction<'_>, &str) -> Result<()> + Send + 'static,
    {
        let id = id.to_owned();
        self.write(move |tx, events| {
            let id = find_live(tx, &id)?;
            f(tx, &id)?;
            touch(tx, events, &id)?;
            load(tx, &id)
        })
        .await
    }
}

/// answer: of the last debate, or else of the last model asked alone.
const SUMMARY: &str = "SELECT q.*,
  EXISTS (SELECT 1 FROM debates d WHERE d.question_id = q.id AND d.ended_at IS NULL) AS debating,
  coalesce(
    (SELECT d.result ->> 'answer' FROM debates d WHERE d.question_id = q.id AND d.result IS NOT NULL
     ORDER BY d.rowid DESC LIMIT 1),
    (SELECT t.claim FROM turns t JOIN debates d ON d.id = t.debate_id
     WHERE d.question_id = q.id AND t.kind = 'answer' AND t.status = 'done' ORDER BY t.rowid DESC LIMIT 1)
  ) AS answer
  FROM questions q";

/// Everything people read in a question. Of a result, not the names of its fields nor the ids it holds.
const TEXTS: &str = "SELECT concat_ws(char(10), q.title, q.context, q.decision,
    (SELECT group_concat(concat_ws(char(10), d.text, d.result ->> 'answer', d.result ->> 'why',
       (SELECT group_concat(concat_ws(char(10), o.value ->> 'title', o.value ->> 'detail'), char(10))
        FROM json_each(d.result, '$.options') o)), char(10)) FROM debates d WHERE d.question_id = q.id),
    (SELECT group_concat(concat_ws(char(10), t.claim, t.against ->> 'why', t.text), char(10))
     FROM turns t JOIN debates d ON d.id = t.debate_id WHERE d.question_id = q.id))
  FROM questions q WHERE q.id = ?";

fn summary(row: &Row<'_>) -> rusqlite::Result<QuestionSummary> {
    let decision: Option<String> = row.get("decision")?;
    let state = match &decision {
        _ if row.get("debating")? => QuestionState::Debating,
        Some(_) => QuestionState::Decided,
        None => QuestionState::YourTurn,
    };
    Ok(QuestionSummary {
        id: row.get("id")?,
        number: row.get("number")?,
        title: row.get("title")?,
        state,
        answer: row.get("answer")?,
        decision,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
        deleted_at: row.get("deleted_at")?,
    })
}

fn load(db: &Connection, id: &str) -> Result<Question> {
    let (id, _) = find(db, id)?;
    let mut question = db.prepare_cached(&format!("{SUMMARY} WHERE q.id = ?"))?.query_row([&id], |row| {
        Ok(Question {
            summary: summary(row)?,
            context: row.get("context")?,
            decision_from: row::json(row, "decision_from")?,
            decided_at: row.get("decided_at")?,
            debates: Vec::new(),
        })
    })?;
    question.debates = debates::list(db, &id)?;
    Ok(question)
}

/// The id of a question given by its id or its number, and whether it is deleted.
fn find(db: &Connection, id: &str) -> Result<(String, bool)> {
    db.prepare_cached("SELECT id, deleted_at IS NOT NULL FROM questions WHERE id = ? OR number = ?")?
        .query_row(params![id, id.parse::<i64>().ok()], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?
        .ok_or_else(|| Error::not_found("question_not_found"))
}

/// The id of a question that can be changed: a deleted one is read-only.
pub(crate) fn find_live(db: &Connection, id: &str) -> Result<String> {
    match find(db, id)? {
        (id, false) => Ok(id),
        (_, true) => Err(Error::conflict("question_deleted")),
    }
}

/// Dates the last change, and announces it.
pub(crate) fn touch(db: &Connection, events: &mut Vec<Event>, id: &str) -> Result<()> {
    db.execute("UPDATE questions SET updated_at = ? WHERE id = ?", params![now(), id])?;
    announce(db, events, id)
}

fn announce(db: &Connection, events: &mut Vec<Event>, id: &str) -> Result<()> {
    let question = db.prepare_cached(&format!("{SUMMARY} WHERE q.id = ?"))?.query_row([id], summary)?;
    events.push(Event::Question { question });
    Ok(())
}

fn title_of(db: &Connection, question_id: &str, choice: &Choice) -> Result<String> {
    let debate = debates::load(db, &choice.debate_id)?;
    let options = debate.result.filter(|_| debate.question_id == question_id).map(|result| result.options);
    let option = options.unwrap_or_default().into_iter().nth(choice.option);
    Ok(option.ok_or_else(|| Error::not_found("option_not_found"))?.title)
}

/// On one line: it is a sentence.
fn clean_title(raw: &str) -> Result<String> {
    let title = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    if title.is_empty() {
        return Err(Error::invalid("title_required"));
    }
    limited(&title, MAX_TITLE, "title_too_long")
}

fn clean_context(raw: &str) -> Result<String> {
    limited(raw.trim(), MAX_CONTEXT, "context_too_long")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::debates::tests::{agreed, ask, drain, end, say};
    use crate::{DebateChange, TurnChange};

    fn code<T>(result: Result<T>) -> String {
        result.err().expect("refused").note.code
    }

    fn titles(questions: Vec<QuestionSummary>) -> Vec<String> {
        questions.into_iter().map(|q| q.title).collect()
    }

    fn chosen(debate: &Debate, option: usize, text: &str) -> DecisionInput {
        DecisionInput { text: text.into(), choice: Some(Choice { debate_id: debate.id.clone(), option }) }
    }

    #[tokio::test]
    async fn the_state_follows_the_debate_and_the_decision() {
        let store = Store::memory().unwrap();
        let id = store.create_question("Raise the price?", "").await.unwrap().summary.id;
        // The list, the question and the event all say the same.
        let mut events = store.events();
        let mut shown = async || {
            let listed = store.questions(false).await.unwrap().remove(0);
            assert_eq!(store.question(&id).await.unwrap().summary, listed);
            let told = drain(&mut events).pop();
            assert!(told.is_none_or(|event| event == Event::Question { question: listed.clone() }));
            (listed.state, listed.answer)
        };
        assert_eq!(shown().await, (QuestionState::YourTurn, None));
        let first = ask(&store, &id).await;
        assert_eq!(shown().await, (QuestionState::Debating, None));
        end(&store, &first, agreed("Yes, in March")).await;
        let answer = Some("Yes, in March".to_owned());
        assert_eq!(shown().await, (QuestionState::YourTurn, answer.clone()));
        store.decide(&id, chosen(&first, 0, "")).await.unwrap();
        assert_eq!(shown().await, (QuestionState::Decided, answer.clone()));

        // Going again keeps the decision, and the last answer until there is another one.
        let second = ask(&store, &id).await;
        assert_eq!(shown().await, (QuestionState::Debating, answer.clone()));
        end(&store, &second, DebateChange { status: Some(DebateStatus::Stopped), ..Default::default() }).await;
        assert_eq!(shown().await, (QuestionState::Decided, answer));
        store.undecide(&id).await.unwrap();
        let third = ask(&store, &id).await;
        end(&store, &third, agreed("No")).await;
        assert_eq!(shown().await, (QuestionState::YourTurn, Some("No".to_owned())));
    }

    #[tokio::test]
    async fn a_decision_is_an_option_or_words_and_can_change() {
        let store = Store::memory().unwrap();
        let id = store.create_question("Raise the price?", "").await.unwrap().summary.id;
        let debate = ask(&store, &id).await;
        assert_eq!(code(store.decide(&id, chosen(&debate, 0, "")).await), "option_not_found", "no result yet");
        end(&store, &debate, agreed("Yes")).await;

        let decided = store.decide(&id, chosen(&debate, 1, " ")).await.unwrap();
        assert_eq!(decided.summary.decision.as_deref(), Some("Wait a year"));
        assert_eq!(decided.decision_from, Some(Choice { debate_id: debate.id.clone(), option: 1 }));
        assert!(decided.decided_at.is_some());
        let words = |text: &str| DecisionInput { text: text.into(), choice: None };
        let decided = store.decide(&id, words(" Only for new clients ")).await.unwrap();
        assert_eq!((decided.summary.decision.as_deref(), decided.decision_from), (Some("Only for new clients"), None));

        let reopened = store.undecide(&id).await.unwrap();
        assert_eq!((reopened.summary.decision, reopened.decision_from, reopened.decided_at), (None, None, None));

        let other = store.create_question("Another one", "").await.unwrap().summary.id;
        assert_eq!(code(store.decide(&other, chosen(&debate, 0, "")).await), "option_not_found");
        assert_eq!(code(store.decide(&id, chosen(&debate, 2, "")).await), "option_not_found");
        assert_eq!(code(store.decide(&id, words(" ")).await), "decision_required");
        assert_eq!(code(store.decide(&id, words(&"é".repeat(8001))).await), "text_too_long");
        assert_eq!(store.question(&id).await.unwrap().summary.decision, None);
    }

    #[tokio::test]
    async fn a_deleted_question_comes_back_whole_until_it_is_erased() {
        let store = Store::memory().unwrap();
        let first = store.create_question("Raise the price?", "We sell to schools").await.unwrap();
        let id = first.summary.id.clone();
        assert_eq!(code(store.forget_question(&id).await), "question_not_deleted");
        let debate = ask(&store, &id).await;
        say(&store, &debate, "claude", 1, "Schools buy in June").await;
        end(&store, &debate, agreed("Yes")).await;
        let before = store.question(&id).await.unwrap();

        store.delete_question(&id).await.unwrap();
        assert!(store.questions(false).await.unwrap().is_empty());
        assert!(store.search("price").await.unwrap().is_empty());
        let deleted = store.questions(true).await.unwrap();
        assert!(deleted[0].deleted_at.is_some());
        store.delete_question(&id).await.unwrap();
        assert_eq!(store.questions(true).await.unwrap(), deleted, "deleting twice changes nothing");
        assert_eq!(store.question(&id).await.unwrap().debates, before.debates, "it can still be read");
        assert_eq!(code(store.undecide(&id).await), "question_deleted");
        assert_eq!(code(store.change_question(&id, QuestionPatch::default()).await), "question_deleted");

        assert_eq!(store.restore_question(&id).await.unwrap(), before);
        assert!(store.questions(true).await.unwrap().is_empty());

        store.delete_question(&id).await.unwrap();
        let mut events = store.events();
        store.forget_question(&id).await.unwrap();
        assert_eq!(drain(&mut events), [Event::Gone { id: id.clone() }]);
        assert_eq!(code(store.question(&id).await), "question_not_found");
        assert_eq!(code(store.debate(&debate.id).await), "debate_not_found");
        assert_eq!(code(store.restore_question(&id).await), "question_not_found");
        let next = store.create_question("Another one", "").await.unwrap().summary;
        assert_eq!(next.number, first.summary.number + 1, "an address is never used twice");
    }

    #[tokio::test]
    async fn search_reads_everything_and_shows_titles_first() {
        let store = Store::memory().unwrap();
        let by_text = store.create_question("Hébergement", "Budget: **100 €**, l’été").await.unwrap().summary.id;
        store.create_question("Un prix plus élevé ?", "").await.unwrap();
        let debate = ask(&store, &by_text).await;
        let turn = say(&store, &debate, "claude", 1, "Le prix des serveurs").await;
        let against = Against { agent_id: "codex".into(), quote: None, why: "Trop cher en août".into() };
        let claim = TurnChange { claim: Some("Louer".into()), against: Some(against), ..Default::default() };
        store.change_turn(&turn.id, claim).await.unwrap();
        end(&store, &debate, agreed("Garder un kumquat")).await;
        store.decide(&by_text, DecisionInput { text: "Chez Mirabelle".into(), choice: None }).await.unwrap();

        let found = async |words: &str| titles(store.search(words).await.unwrap());
        assert_eq!(found("PRIX").await, ["Un prix plus élevé ?", "Hébergement"]);
        assert_eq!(found("eleve prix").await, ["Un prix plus élevé ?"]);
        // Words can come from different places. A part of a word is enough.
        for words in ["l'ete 100", "louer hebergement", "aout", "kumquat", "mirab", "raise", "new fact"] {
            assert_eq!(found(words).await, ["Hébergement"], "{words}");
        }
        for words in ["absent prix", "agreement", debate.id.as_str(), "claude"] {
            assert!(found(words).await.is_empty(), "{words}");
        }
        assert_eq!(found(" ").await.len(), 2);
    }

    #[tokio::test]
    async fn a_question_is_checked_and_found_by_its_number() {
        let store = Store::memory().unwrap();
        let made = store.create_question(" Raise\n the  price? ", " As **is** ").await.unwrap();
        assert_eq!((made.summary.title.as_str(), made.context.as_str()), ("Raise the price?", "As **is**"));
        assert_eq!(store.question("1").await.unwrap(), made);
        for unknown in ["2", "ghost", ""] {
            assert_eq!(code(store.question(unknown).await), "question_not_found", "{unknown}");
        }

        store.create_question("Another one", "").await.unwrap();
        // Dates have a precision of a millisecond.
        store.write(|tx, _| Ok(tx.execute("UPDATE questions SET updated_at = 1", [])?)).await.unwrap();
        let context = QuestionPatch { context: Some(String::new()), ..Default::default() };
        let changed = store.change_question("1", context).await.unwrap();
        assert_eq!((changed.summary.title.as_str(), changed.context.as_str()), ("Raise the price?", ""));
        assert_eq!(titles(store.questions(false).await.unwrap()), ["Raise the price?", "Another one"]);

        assert_eq!(code(store.create_question(" \n", "").await), "title_required");
        assert_eq!(code(store.create_question(&"é".repeat(301), "").await), "title_too_long");
        assert_eq!(code(store.create_question("x", &"é".repeat(24_001)).await), "context_too_long");
        store.create_question(&"é".repeat(300), &"é".repeat(24_000)).await.unwrap();
    }
}
