//! A question from the first word to the decision, seen from the outside: what a person sends, what the live stream
//! shows, what is kept.

mod common;

use std::collections::HashMap;
use std::pin::pin;
use std::process::{Command, Stdio};
use std::time::Duration;

use agora_agents::{Engine, Secrets};
use agora_server::App;
use agora_store::Store;
use agora_types::*;
use common::*;
use futures_util::FutureExt;
use reqwest::Method;
use serde_json::{Value, json};
use tokio::io::AsyncWriteExt;
use tokio::net::TcpStream;
use tokio::time::sleep;

/// What a tab shows: a turn replaces, a delta appends where the text ends.
#[derive(Default)]
struct Screen(HashMap<String, String>);

impl Screen {
    fn show(&mut self, event: &Event) {
        match event {
            Event::Turn { turn } => {
                self.0.insert(turn.id.clone(), turn.text.clone());
            }
            Event::Delta { turn_id, at, text, .. } => {
                let shown = self.0.entry(turn_id.clone()).or_default();
                assert_eq!(shown.encode_utf16().count(), *at, "nothing was missed");
                shown.push_str(text);
            }
            _ => {}
        }
    }
}

#[tokio::test]
async fn a_question_goes_from_the_first_answers_to_the_decision() {
    let models = Models::new(debating).await;
    let server = Server::new().await;
    let me = server.person();
    assert!(!me.get::<Instance>("/instance").await.ready);
    assert_eq!(me.refused(Method::POST, "/questions", json!({ "title": "Which?" })).await.1, "no_agent_available");
    assert!(me.questions("").await.is_empty() && me.questions("?deleted=true").await.is_empty(), "nothing is left");

    let agents = me.hire(&models, ["Alpha", "Beta", "Gamma"]).await;
    assert!(me.get::<Instance>("/instance").await.ready);
    let mut tab = me.live().await;
    let asked: Question = me.post("/questions", json!({ "title": "Which database?", "context": "One server." })).await;
    let id = asked.summary.id.clone();
    // The refused one never existed: it took no number.
    assert_eq!((asked.summary.number, asked.summary.state), (1, QuestionState::Debating));
    assert_eq!(asked.debates.len(), 1);

    let mut screen = Screen::default();
    tab.until("the end of the debate", |event| {
        screen.show(&event);
        matches!(event, Event::Debate { debate } if debate.ended_at.is_some()).then_some(())
    })
    .await;

    let question = me.question(&asked.summary.number.to_string()).await;
    assert_eq!((question.summary.id, question.summary.state), (id.clone(), QuestionState::YourTurn));
    assert_eq!(question.summary.answer.as_deref(), Some("Keep SQLite."));
    let debate = &question.debates[0];
    assert_eq!((debate.status, debate.round, debate.rounds), (DebateStatus::Done, 3, 3));
    // Everyone speaks once per round, and tabs show exactly what is stored.
    let spoken: Vec<_> = debate.turns.iter().map(|turn| (turn.round, turn.kind, turn.agent_id.as_str())).collect();
    let rounds = [(1, Move::First), (2, Move::Attack), (3, Move::LastWord)];
    let expected: Vec<_> =
        rounds.iter().flat_map(|(n, kind)| agents.iter().map(|a| (*n, *kind, a.id.as_str()))).collect();
    assert_eq!(spoken, expected);
    for turn in &debate.turns {
        assert_eq!((turn.status, &screen.0[&turn.id]), (TurnStatus::Done, &turn.text));
        assert!(!turn.text.contains("CLAIM") && !turn.text.contains("AGAINST"), "{}", turn.text);
    }
    let changed = &debate.result.as_ref().expect("a result").changed;
    assert_eq!(
        changed.iter().map(|c| (&c.agent_id, c.before.as_str())).collect::<Vec<_>>(),
        [(&agents[0].id, "Postgres it is.")]
    );

    // The first answers are blind, the others are not.
    let knows = |call: &Call| call.prompt.contains("One file is enough");
    assert_eq!(models.calls().iter().map(knows).collect::<Vec<_>>(), [&[false; 3][..], &[true; 7]].concat());

    let decision = format!("/questions/{id}/decision");
    let choice = json!({ "choice": { "debateId": debate.id, "option": 0 } });
    let decided: Question = me.put(&decision, choice).await;
    assert_eq!(
        (decided.summary.state, decided.summary.decision.as_deref()),
        (QuestionState::Decided, Some("Keep SQLite"))
    );
    let missing = json!({ "choice": { "debateId": debate.id, "option": 7 } });
    assert_eq!(me.refused(Method::PUT, &decision, missing).await, (404, "option_not_found".into()));
    let reopened = me.request(Method::DELETE, &decision).send().await.unwrap().json::<Question>().await.unwrap();
    assert_eq!((reopened.summary.state, reopened.summary.decision), (QuestionState::YourTurn, None));
}

#[tokio::test]
async fn going_again_starts_from_what_was_said() {
    let models = Models::new(debating).await;
    let server = Server::new().await;
    let me = server.person();
    let agents = me.hire(&models, ["Alpha", "Beta"]).await;
    let id = me.ask("Which database?").await.summary.id;
    me.settled(&id).await;

    let again = format!("/questions/{id}/debates");
    let debate: Debate = me.post(&again, json!({ "text": "We now have two servers." })).await;
    assert_eq!((debate.text.as_str(), debate.agent_ids.len()), ("We now have two servers.", 2));
    me.settled(&id).await;
    let read: Vec<_> = models.calls().iter().map(|call| call.prompt.contains("We now have two servers.")).collect();
    assert_eq!(read, [[false; 7], [true; 7]].concat());

    // One model alone answers, without a debate or a result. The last result stays the answer.
    let alone: Debate = me.post(&again, json!({ "text": "Sure?", "agentIds": [agents[1].id] })).await;
    let question = me.settled(&id).await;
    let turns: Vec<_> = question.debates[2].turns.iter().map(|turn| (turn.kind, &turn.agent_id)).collect();
    assert_eq!((question.debates[2].id.as_str(), turns), (alone.id.as_str(), vec![(Move::Answer, &agents[1].id)]));
    assert_eq!(
        (question.debates[2].result.is_none(), question.summary.answer.as_deref()),
        (true, Some("Keep SQLite."))
    );
}

#[tokio::test]
async fn a_question_for_one_model_shows_its_answer() {
    let models = Models::new(debating).await;
    let server = Server::new().await;
    let me = server.person();
    let agents = me.hire(&models, ["Alpha", "Beta"]).await;
    let asked: Question = me.post("/questions", json!({ "title": "Which?", "agentIds": [agents[1].id] })).await;
    let question = me.settled(&asked.summary.id).await;
    assert_eq!(
        (question.summary.answer.as_deref(), question.debates[0].result.is_none()),
        (Some("SQLite it is."), true)
    );
    let _: Debate = me.post(&format!("/questions/{}/debates", asked.summary.id), json!({})).await;
    assert_eq!(me.settled(&asked.summary.id).await.summary.answer.as_deref(), Some("Keep SQLite."));
}

#[tokio::test]
async fn a_deleted_question_comes_back_until_it_is_erased() {
    let models = Models::new(silent).await;
    let server = Server::new().await;
    let me = server.person();
    me.hire(&models, ["Alpha", "Beta"]).await;
    let id = me.ask("Où héberger ?").await.summary.id;
    let path = format!("/questions/{id}");
    eventually("both are writing", async || (models.open() == 2).then_some(())).await;
    assert_eq!(
        me.refused(Method::DELETE, &format!("{path}/forever"), json!({})).await,
        (409, "question_not_deleted".into())
    );

    me.send(Method::DELETE, &path).await;
    eventually("both hung up", async || (models.open() == 0).then_some(())).await;
    assert!(me.questions("").await.is_empty() && me.questions("?q=heberger").await.is_empty());
    assert_eq!(me.questions("?deleted=true").await[0].id, id);
    assert_eq!(me.refused(Method::PATCH, &path, json!({ "title": "?" })).await, (409, "question_deleted".into()));

    let back: Question = me.post(&format!("{path}/restore"), json!({})).await;
    assert_eq!((back.summary.deleted_at, back.debates[0].status), (None, DebateStatus::Stopped));
    let _: Question = me.patch(&path, json!({ "title": "Où héberger le site ?" })).await;
    assert_eq!(me.questions("?q=HEBERGER%20site").await[0].id, id);

    me.send(Method::DELETE, &path).await;
    me.send(Method::DELETE, &format!("{path}/forever")).await;
    assert_eq!(me.refused(Method::GET, &path, json!({})).await, (404, "question_not_found".into()));
}

#[tokio::test]
async fn nothing_is_debated_on_a_question_deleted_at_the_same_moment() {
    let models = Models::new(silent).await;
    let store = Store::memory().unwrap();
    let engine = Engine::new(store.clone(), Secrets::ephemeral(), true);
    let plan = NewProvider { vendor: Vendor::Custom, key: None, base_url: Some(models.url.clone()) };
    let provider_id = engine.add_provider(plan).await.unwrap().id;
    let alpha = NewAgent { name: "Alpha".into(), provider_id, model: Some("alpha".into()), effort: None };
    store.create_agent(alpha).await.unwrap();
    let id = store.create_question("Which database?", "").await.unwrap().summary.id;

    let app = App { store: store.clone(), engine: engine.clone(), allow_open: false };
    let mut deleting = pin!(app.delete(&id));
    // Begun, then left there while the other request gets through.
    assert!(deleting.as_mut().now_or_never().is_none());
    sleep(Duration::from_millis(50)).await;
    let _ = engine.ask(&id, "", None).await;
    deleting.await.unwrap();
    assert_eq!(store.question(&id).await.unwrap().summary.state, QuestionState::YourTurn);
}

#[tokio::test]
async fn stopping_hangs_up_and_keeps_what_was_said() {
    let models = Models::new(silent).await;
    let server = Server::new().await;
    let me = server.person();
    me.hire(&models, ["Alpha", "Beta"]).await;
    let mut tab = me.live().await;
    let id = me.ask("Which database?").await.summary.id;
    let shown = tab.until("the first words", |event| match event {
        Event::Delta { question_id, .. } => Some(question_id),
        Event::Turn { turn } if !turn.text.is_empty() => Some(turn.question_id),
        _ => None,
    });
    assert_eq!(shown.await, id);
    let again = format!("/questions/{id}/debates");
    assert_eq!(me.refused(Method::POST, &again, json!({})).await, (409, "debate_running".into()));

    let debate = me.question(&id).await.debates[0].id.clone();
    me.send(Method::POST, &format!("/debates/{debate}/stop")).await;
    let question = me.question(&id).await;
    assert_eq!((question.summary.state, question.debates[0].status), (QuestionState::YourTurn, DebateStatus::Stopped));
    assert!(question.debates[0].turns.iter().all(|t| t.status == TurnStatus::Stopped && t.text.starts_with("Let me")));
    eventually("both hung up", async || (models.open() == 0).then_some(())).await;
    assert_eq!(me.refused(Method::POST, "/debates/nope/stop", json!({})).await, (404, "debate_not_found".into()));

    models.now(debating);
    let _: Debate = me.post(&again, json!({})).await;
    assert_eq!(me.settled(&id).await.debates[1].status, DebateStatus::Done);
}

#[tokio::test]
async fn a_question_is_debated_even_when_the_tab_is_closed_at_once() {
    let models = Models::new(debating).await;
    let server = Server::new().await;
    let me = server.person();
    me.hire(&models, ["Alpha", "Beta"]).await;
    let host = server.url.strip_prefix("http://").unwrap();
    let body = json!({ "title": "Still there?" }).to_string();
    let request = format!(
        "POST /api/questions HTTP/1.1\r\nhost: {host}\r\ncontent-type: application/json\r\ncontent-length: {}\r\n\r\n{body}",
        body.len()
    );
    for i in 0..60 {
        let mut socket = TcpStream::connect(host).await.unwrap();
        socket.write_all(request.as_bytes()).await.unwrap();
        // Closed at a different point of the work each time.
        sleep(Duration::from_micros(i * 100)).await;
    }
    let kept = eventually("every question kept has its result", async || {
        let kept = me.questions("").await;
        (!kept.is_empty() && kept.iter().all(|question| question.answer.is_some())).then_some(kept)
    })
    .await;
    assert!(me.questions("?deleted=true").await.is_empty(), "{} kept", kept.len());
}

#[tokio::test]
async fn a_restart_in_the_middle_leaves_nothing_hanging() {
    let models = Models::new(silent).await;
    let server = Server::new().await;
    let me = server.person();
    me.hire(&models, ["Alpha", "Beta"]).await;
    let id = me.ask("Which database?").await.summary.id;
    eventually("both are writing", async || (models.open() == 2).then_some(())).await;

    let recovered = server.after_power_cut().await;
    let mut tab = me.live().await;
    let restarted = server.restart().await;
    within("open tabs are let go", async { while tab.next().await.is_some() {} }).await;
    eventually("the models hung up", async || (models.open() == 0).then_some(())).await;

    models.now(debating);
    for server in [recovered, restarted] {
        let me = server.person();
        let cut = me.question(&id).await.debates.remove(0);
        assert_eq!((cut.status, cut.error.expect("a reason").code.as_str()), (DebateStatus::Error, "server_restarted"));
        assert!(cut.turns.iter().all(|turn| turn.ended_at.is_some()));
        // The key sealed before the restart still opens the provider.
        let _: Debate = me.post(&format!("/questions/{id}/debates"), json!({})).await;
        assert_eq!(me.settled(&id).await.debates[1].status, DebateStatus::Done);
    }
}

#[tokio::test]
async fn a_tab_that_reconnects_is_told_to_read_again() {
    let server = Server::new().await;
    let me = server.person();
    let mut first = me.live().await;
    let frame = within("the first frame", first.response.chunk()).await.unwrap().unwrap();
    let frame = String::from_utf8(frame.to_vec()).unwrap();
    let id = frame.lines().find_map(|l| l.strip_prefix("id:")).expect("an id to give back").trim();
    let back = me.request(Method::GET, "/stream").header("last-event-id", id).send().await.unwrap();
    let mut back = Live { response: back, buffer: String::new() };
    assert_eq!(within("the news", back.next()).await, Some(Event::Resync));
    let _: Settings = me.patch("/settings", json!({ "rounds": 2 })).await;
    assert_eq!(within("the change", first.next()).await, Some(Event::Settings), "nothing to read again the first time");
}

#[tokio::test]
async fn an_export_nobody_reads_to_the_end_is_not_a_crash() {
    let dir = tempfile::tempdir().unwrap();
    Store::open(&dir.path().join("questions.db")).unwrap().create_question("Which database?", "").await.unwrap();
    let mut agora = Command::new(env!("CARGO_BIN_EXE_agora"));
    let agora = agora.args(["export", "1", "--data-dir"]).arg(dir.path()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut running = agora.spawn().unwrap();
    drop(running.stdout.take());
    let said = String::from_utf8(running.wait_with_output().unwrap().stderr).unwrap();
    assert!(said.starts_with("agora: Broken pipe"), "{said}");
}

#[tokio::test]
async fn a_question_leaves_as_one_file() {
    let models = Models::new(debating).await;
    let server = Server::new().await;
    let me = server.person();
    me.hire(&models, ["Alpha", "Beta"]).await;
    let id = me.ask("Which <b>database</b>?").await.summary.id;
    me.settled(&id).await;
    let get = async |format: &str| {
        let file = me.request(Method::GET, &format!("/questions/{id}/export{format}")).send().await.unwrap();
        let of = |name: &str| file.headers()[name].to_str().unwrap().to_owned();
        (of("content-type"), of("content-disposition"), of("content-security-policy"), file.text().await.unwrap())
    };
    let (kind, name, policy, page) = get("").await;
    assert_eq!(kind, "text/html; charset=utf-8");
    assert_eq!(name, "attachment; filename=\"agora-1.html\"");
    assert!(policy.starts_with("default-src 'none'") && page.contains("<h1>Which &lt;b&gt;database&lt;/b&gt;?</h1>"));
    let (kind, name, _, page) = get("?format=md").await;
    assert_eq!((kind.as_str(), name.as_str()), ("text/markdown; charset=utf-8", "attachment; filename=\"agora-1.md\""));
    assert!(page.starts_with("# Which \\<b\\>database\\</b\\>?\n"), "{page}");
    assert_eq!(me.refused(Method::GET, &format!("/questions/{id}/export?format=pdf"), Value::Null).await.0, 400);
}
