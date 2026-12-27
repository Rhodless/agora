use std::collections::HashMap;

use agora_types::{MessageHit, ProblemHit, SearchResults, SolutionHit};
use rusqlite::Connection;
use unicode_normalization::UnicodeNormalization;

use crate::text::{fold, plain};
use crate::{Result, Store, people, row};

/// Results of each kind.
const LIMIT: usize = 8;
/// Longest excerpt, in characters, and what it shows before the word that was found: a phone shows about forty.
const EXCERPT: usize = 160;
const BEFORE_HIT: usize = 24;

impl Store {
    /// Problems with their decision, solutions, messages and consensus, ignoring case and accents. Eight results of each
    /// at most.
    pub async fn search(&self, query: &str) -> Result<SearchResults> {
        let query: String = query.chars().take(200).collect();
        let words: Vec<String> = fold(&query).split_whitespace().take(8).map(str::to_owned).collect();
        if words.is_empty() {
            return Ok(SearchResults::default());
        }
        // Reads everything each time. An FTS5 index answers sooner but misses words people type: those of two characters
        // with `trigram`, most of them in Chinese or Japanese; parts of words, and languages without spaces, with `unicode61`.
        self.read_apart(move |tx| {
            let names = people::names(tx)?;
            Ok(SearchResults {
                problems: problems(tx, &words, &names)?,
                solutions: solutions(tx, &words)?,
                messages: messages(tx, &words, &names)?,
            })
        })
        .await
    }
}

/// SQL condition: `text` holds every word of `?1`, a JSON list.
fn holds_all(text: &str) -> String {
    format!("NOT EXISTS (SELECT 1 FROM json_each(?1) WHERE instr(fold({text}), value) = 0)")
}

/// Those found by their title first, then the latest.
fn problems(db: &Connection, words: &[String], names: &HashMap<String, String>) -> Result<Vec<ProblemHit>> {
    let mut query = db.prepare_cached(&format!(
        "SELECT id, title, icon, status, decision, body_text FROM problems WHERE archived_at IS NULL AND {}
         ORDER BY {} DESC, updated_at DESC LIMIT {LIMIT}",
        holds_all("title || char(10) || decision || char(10) || body_text"),
        holds_all("title"),
    ))?;
    let hits = query.query_map([row::to_json(&words)], |row| {
        let text =
            format!("{}\n{}", plain(&row.get::<_, String>("decision")?, names), row.get::<_, String>("body_text")?);
        Ok(ProblemHit {
            id: row.get("id")?,
            title: row.get("title")?,
            icon: row.get("icon")?,
            status: row.get("status")?,
            excerpt: excerpt(&text, words),
        })
    })?;
    Ok(hits.collect::<rusqlite::Result<_>>()?)
}

fn solutions(db: &Connection, words: &[String]) -> Result<Vec<SolutionHit>> {
    let mut query = db.prepare_cached(&format!(
        "SELECT s.id, s.problem_id, p.title AS problem_title, s.title, s.status
         FROM solutions s JOIN problems p ON p.id = s.problem_id
         WHERE p.archived_at IS NULL AND {} ORDER BY s.updated_at DESC LIMIT {LIMIT}",
        holds_all("concat_ws(char(10), s.title, s.summary, s.pros, s.cons, s.compromise)"),
    ))?;
    let hits = query.query_map([row::to_json(&words)], |row| {
        Ok(SolutionHit {
            id: row.get("id")?,
            problem_id: row.get("problem_id")?,
            problem_title: row.get("problem_title")?,
            title: row.get("title")?,
            status: row::text(row, "status")?,
        })
    })?;
    Ok(hits.collect::<rusqlite::Result<_>>()?)
}

/// Searches the text as it reads: neither its markdown nor the ids of its mentions.
fn messages(db: &Connection, words: &[String], names: &HashMap<String, String>) -> Result<Vec<MessageHit>> {
    let mut query = db.prepare_cached(
        "SELECT m.id, m.problem_id, p.title AS problem_title, m.thread_id, m.author_kind, m.author_id, m.created_at,
           concat_ws(char(10, 10), m.text, d.consensus ->> 'text') AS text
         FROM messages m JOIN problems p ON p.id = m.problem_id
         LEFT JOIN debates d ON d.id = m.debate_id AND m.kind = 'debate'
         WHERE p.archived_at IS NULL AND m.deleted_at IS NULL ORDER BY m.created_at DESC",
    )?;
    let mut rows = query.query([])?;
    let mut hits = Vec::new();
    while hits.len() < LIMIT
        && let Some(row) = rows.next()?
    {
        let text = plain(&row.get::<_, String>("text")?, names);
        let folded = fold(&text);
        if words.iter().all(|word| folded.contains(word)) {
            hits.push(MessageHit {
                id: row.get("id")?,
                problem_id: row.get("problem_id")?,
                problem_title: row.get("problem_title")?,
                thread_id: row.get("thread_id")?,
                author_kind: row::text(row, "author_kind")?,
                author_id: row.get("author_id")?,
                excerpt: excerpt(&text, words),
                created_at: row.get("created_at")?,
            });
        }
    }
    Ok(hits)
}

/// The passage around the first word found, on one line.
fn excerpt(text: &str, words: &[String]) -> String {
    let line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let line: Vec<char> = line.nfc().collect();
    let hit = first_hit(&line, words);
    let start = hit.saturating_sub(BEFORE_HIT);
    // Goes back to the start of the word, unless the language puts no spaces between them.
    let start = match line[..start].iter().rev().take(BEFORE_HIT).position(|c| *c == ' ') {
        Some(back) => start - back,
        None if start <= BEFORE_HIT => 0,
        None => start,
    };
    let end = line.len().min(start + EXCERPT);
    let cut: String = line[start..end].iter().collect();
    format!("{}{cut}{}", if start > 0 { "…" } else { "" }, if end < line.len() { "…" } else { "" })
}

/// Position in `line` of the first word found, 0 when there is none.
fn first_hit(line: &[char], words: &[String]) -> usize {
    let text: String = line.iter().collect();
    let folded = fold(&text);
    let Some(hit) = words.iter().filter_map(|word| folded.find(word)).min() else { return 0 };
    // Folding changes lengths: walk the line until what was folded reaches the hit.
    let mut length = 0;
    let before = line.iter().take_while(|c| {
        length += fold(c.encode_utf8(&mut [0; 4])).len();
        length <= hit
    });
    before.count()
}

#[cfg(test)]
mod tests {
    use std::time::{Duration, Instant};

    use agora_types::{Actor, ActorKind, ProblemPatch, SolutionPatch};

    use super::*;
    use crate::problems::tests::{message, problem, store};

    #[tokio::test]
    async fn a_message_is_found_by_what_people_read() {
        let store = store().await;
        let id = problem(&store).await;
        message(&store, &id, "ana", "done", 1, "Voir a\\_b et **mi**-temps avec <@bob>, l’Élève").await;
        let found = async |query: &str| {
            let hits = store.search(query).await.unwrap().messages;
            hits.into_iter().map(|hit| hit.excerpt).collect::<Vec<_>>()
        };
        for query in ["a_b", "MI-TEMPS", "@bob", "l'eleve temps"] {
            assert_eq!(found(query).await, ["Voir a_b et mi-temps avec @bob, l’Élève"], "{query}");
        }
        for query in ["a\\_b", "temps absent", " "] {
            assert!(found(query).await.is_empty(), "{query}");
        }
    }

    #[tokio::test]
    async fn titles_come_first_and_archived_problems_never() {
        let store = store().await;
        let titled = |title: &str| ProblemPatch { title: Some(title.to_owned()), ..Default::default() };
        let by_title = store.create_problem("ana", titled("Prix élevé")).await.unwrap().summary.id;
        let by_page = store.create_problem("ana", titled("Autre")).await.unwrap().summary.id;
        store
            .write(|tx, _| {
                Ok(tx.execute(
                    "UPDATE problems SET body_text = 'Le prix, 100%', updated_at = 9e12 WHERE title = 'Autre'",
                    [],
                )?)
            })
            .await
            .unwrap();
        let author = Actor { kind: ActorKind::User, id: "ana".to_owned() };
        let solution = SolutionPatch { title: Some("Baisser les PRIX".to_owned()), ..Default::default() };
        store.create_solution(&by_page, author, solution).await.unwrap();

        let results = store.search("prix").await.unwrap();
        let found: Vec<_> = results.problems.iter().map(|hit| hit.id.as_str()).collect();
        assert_eq!(found, [&by_title, &by_page]);
        assert_eq!(results.solutions[0].problem_title, "Autre");
        assert_eq!(store.search("100% prix").await.unwrap().problems[0].excerpt, "Le prix, 100%");

        store.write(|tx, _| Ok(tx.execute("UPDATE problems SET archived_at = 1", [])?)).await.unwrap();
        assert_eq!(store.search("prix").await.unwrap(), SearchResults::default());
    }

    #[tokio::test]
    async fn what_was_decided_is_found_and_what_was_deleted_is_not() {
        let store = store().await;
        let id = problem(&store).await;
        let decision = ProblemPatch { decision: Some("We go with **kumquat**".to_owned()), ..Default::default() };
        store.patch_problem(&id, "ana", decision).await.unwrap();
        let ana = Actor { kind: ActorKind::User, id: "ana".to_owned() };
        let solution = SolutionPatch {
            title: Some("Fruit".to_owned()),
            pros: Some(vec!["Ripe persimmon".to_owned()]),
            cons: Some(vec!["Bitter quince".to_owned()]),
            ..Default::default()
        };
        store.create_solution(&id, ana, solution).await.unwrap();
        message(&store, &id, "ana", "done", 1, "A medlar").await;
        store
            .write(|tx, _| {
                Ok(tx.execute_batch(
                    r#"INSERT INTO debates (id, problem_id, message_id, question, agent_ids, skipped, rounds, round, status, consensus, started_by, created_at)
                         SELECT 'd', problem_id, id, '?', '[]', '[]', 1, 1, 'done', '{"text":"**Prefer** a loquat"}', 'ana', 1 FROM messages;
                       UPDATE messages SET kind = 'debate', debate_id = 'd';"#,
                )?)
            })
            .await
            .unwrap();

        assert_eq!(store.search("KUMQUAT").await.unwrap().problems[0].excerpt, "We go with kumquat");
        for query in ["persimmon", "quince"] {
            assert_eq!(store.search(query).await.unwrap().solutions.len(), 1, "{query}");
        }
        assert_eq!(store.search("loquat").await.unwrap().messages[0].excerpt, "A medlar Prefer a loquat");
        store.write(|tx, _| Ok(tx.execute("UPDATE messages SET deleted_at = 1", [])?)).await.unwrap();
        for query in ["medlar", "loquat"] {
            assert_eq!(store.search(query).await.unwrap(), SearchResults::default(), "{query}");
        }
    }

    #[tokio::test]
    async fn a_search_and_the_rest_do_not_wait_for_each_other() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("agora.db")).unwrap();
        let (searching, runtime) = (store.clone(), tokio::runtime::Handle::current());
        let answered = store.write(move |_, _| {
            let (done, wait) = std::sync::mpsc::channel();
            runtime.spawn(async move { done.send(searching.search("x").await.is_ok()) });
            Ok(wait.recv_timeout(Duration::from_secs(10)))
        });
        assert_eq!(answered.await.unwrap(), Ok(true));
    }

    #[test]
    fn an_excerpt_surrounds_the_first_word_found() {
        let words = |list: &[&str]| list.iter().map(|w| (*w).to_owned()).collect::<Vec<_>>();
        assert_eq!(excerpt("a\n\n  b", &words(&["b"])), "a b");
        let long = format!("{}une cible {}", "œuvre ".repeat(50), "fin ".repeat(50));
        let cut = excerpt(&long, &words(&["cible"]));
        assert!(cut.starts_with("…œuvre œuvre œuvre œuvre une cible fin") && cut.ends_with('…'), "{cut}");
        assert_eq!(cut.chars().count(), EXCERPT + 2);
        // No spaces: cut anywhere rather than lose the word.
        assert!(excerpt(&format!("{}目標", "問".repeat(200)), &words(&["目標"])).ends_with("目標"));
    }

    /// `cargo test -p agora-store speed -- --ignored --nocapture`
    #[tokio::test]
    #[ignore = "a measure, sensitive to what else the machine does"]
    async fn speed_of_the_list_and_of_search() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("agora.db")).unwrap();
        store
            .write(|tx, _| {
                tx.execute_batch(
                    "INSERT INTO users (id, name, role, status, color, created_at) VALUES ('ana', 'Ana', 'member', 'active', 'gray', 0);
                     WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 500)
                     INSERT INTO problems (id, number, title, icon, status, priority, tags, body_text, created_by, created_at, updated_at)
                     SELECT 'p' || i, i, 'Problem ' || i, '', 'open', 'low', '[]', replace(hex(zeroblob(1000)), '00', 'mot é '), 'ana', i, i FROM n;
                     WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 19999)
                     INSERT INTO messages (id, problem_id, author_kind, author_id, kind, status, text, created_at)
                     SELECT 'm' || i, 'p' || (i % 500 + 1), 'user', 'bob', 'text', 'done',
                       'Message **' || i || '** ' || replace(hex(zeroblob(iif(i % 3, 5, 40))), '00', CASE i % 5
                         WHEN 0 THEN 'The customers accept a _higher_ price. ' WHEN 1 THEN 'Un prix plus **élevé** avant l’été. '
                         WHEN 2 THEN '顧客は高い価格を受け入れます。' WHEN 3 THEN '客户会接受更高的价格。' ELSE '고객은 더 높은 가격을 받아들입니다. ' END), i FROM n;
                     INSERT INTO reads SELECT 'ana', id, 9e12 FROM problems;",
                )?;
                Ok(())
            })
            .await
            .unwrap();
        let mut list = Duration::MAX;
        for _ in 0..10 {
            let start = Instant::now();
            assert_eq!(store.problems("ana").await.unwrap().len(), 500);
            list = list.min(start.elapsed());
        }
        for query in ["introuvable", "價錢", "価格", "价格"] {
            let start = Instant::now();
            let search = tokio::spawn({
                let store = store.clone();
                async move { store.search(query).await.unwrap().messages.len() }
            });
            let mut wait = Duration::ZERO;
            while !search.is_finished() {
                let asked = Instant::now();
                store.user("ana").await.unwrap();
                wait = wait.max(asked.elapsed());
            }
            let (found, took) = (search.await.unwrap(), start.elapsed());
            println!("{query}: {found} messages in {took:?}, longest wait of someone else {wait:?}");
        }
        println!("list: {list:?}");
        assert!(list < Duration::from_millis(10), "{list:?}");
    }
}
