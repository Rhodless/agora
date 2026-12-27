//! Agents at work, seen from the outside: what a person sends, what the live stream shows, what stays on the page.

mod common;

use std::collections::HashMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use agora_server::Options;
use agora_types::*;
use common::*;
use reqwest::Method;
use serde_json::json;
use tokio::io::AsyncWriteExt;
use tokio::net::TcpStream;
use tokio::sync::Notify;
use tokio::time::sleep;

/// Everyone gives an opinion, then the consensus is written.
fn agreeing(agents: &[Agent]) -> impl Fn(&Call) -> Answer + Send + Sync + use<> {
    let consensus = consensus(&agents.iter().map(|a| a.name.as_str()).collect::<Vec<_>>());
    move |call| Answer::Say(if call.asks_for_consensus() { consensus.clone() } else { opinion(&call.model) })
}

fn silent(_: &Call) -> Answer {
    Answer::Hang("Let me think")
}

/// What a tab shows: a message replaces, a delta appends.
#[derive(Default)]
struct Screen(HashMap<String, String>);

impl Screen {
    fn show(&mut self, event: &Event) {
        match event {
            Event::Message { message } => {
                self.0.insert(message.id.clone(), message.text.clone());
            }
            Event::Delta { id, text, .. } => self.0.entry(id.clone()).or_default().push_str(text),
            _ => {}
        }
    }
}

async fn rounds(ada: &Person, n: u8) {
    let _: Settings = ada.patch("/settings", json!({ "debateRounds": n })).await;
}

async fn card(ada: &Person, problem: &str) -> Message {
    let conversation = ada.conversation(problem).await;
    conversation.into_iter().rfind(|m| m.kind == MessageKind::Debate).expect("a debate card")
}

async fn finished(person: &Person, problem: &str, id: &str) -> Message {
    eventually("the message is finished", async || {
        let conversation = person.conversation(problem).await;
        conversation.into_iter().find(|m| m.id == id && over(m))
    })
    .await
}

#[tokio::test]
async fn a_debate_goes_from_the_question_to_a_solution_on_the_page() {
    let models = Models::new(silent).await;
    let server = Server::new().await;
    let ada = server.solo().await;
    let agents = ada.hire(&models, ["Alpha", "Beta", "Gamma"]).await;
    models.now(agreeing(&agents));
    rounds(&ada, 2).await;
    let problem = ada.problem("Which database?").await.summary.id;

    let mut live = ada.live().await;
    let question = ada.say(&problem, "<@agents> SQLite or Postgres?").await;

    let mut screen = Screen::default();
    let mut positions = Vec::new();
    let card = live
        .until("the consensus", |event| {
            screen.show(&event);
            let Event::Message { message } = event else { return None };
            if message.kind == MessageKind::Position && over(&message) {
                positions.push((message.round, message.thread_id.clone(), message.id.clone()));
            }
            (message.kind == MessageKind::Debate && over(&message)).then_some(message)
        })
        .await;

    assert_eq!((card.status, card.text.as_str()), (MessageStatus::Done, "Keep SQLite."));
    assert_eq!((card.reply_to.as_ref(), card.author_id.as_str()), (Some(&question.id), ALL_AGENTS));
    let debate = card.debate.expect("the card carries its debate");
    assert_eq!((debate.status, debate.round, debate.rounds), (DebateStatus::Done, 2, 2));
    assert_eq!(debate.question, "SQLite or Postgres?");
    assert_eq!(debate.agent_ids, agents.each_ref().map(|a| a.id.clone()));
    assert_eq!(debate.consensus.expect("a consensus").outcome, Outcome::Agreement);

    // Everyone speaks once per round, in the thread of the card, and tabs show exactly what is stored.
    let replies = ada.replies(&card.id).await;
    let spoken: Vec<_> = replies.iter().map(|m| (m.round, m.author_id.clone(), m.status)).collect();
    let expected: Vec<_> =
        [1, 2].iter().flat_map(|r| agents.iter().map(|a| (Some(*r), a.id.clone(), MessageStatus::Done))).collect();
    assert_eq!(spoken, expected);
    assert_eq!(positions.len(), 6);
    for reply in &replies {
        assert!(reply.text.starts_with("The opinion of"));
        assert_eq!(screen.0[&reply.id], reply.text);
    }

    // Opinions are independent in the first round, and answer each other in the second.
    let asked: Vec<Call> = models.calls().into_iter().filter(|c| !c.asks_for_consensus()).collect();
    let knows_others = |c: &Call| c.prompt.contains("The opinion of");
    assert_eq!(asked.iter().map(knows_others).collect::<Vec<_>>(), [false, false, false, true, true, true]);

    assert_eq!(ada.status_of(&problem).await, ProblemStatus::ToDecide);

    // Nothing reaches the page until someone adopts it; adopting twice adds it once.
    assert!(ada.get::<ProblemDetail>(&format!("/problems/{problem}")).await.solutions.is_empty());
    let adopt = format!("/debates/{}/adopt", debate.id);
    let solution: Solution = ada.post(&adopt, json!({ "index": 0 })).await;
    let again: Solution = ada.post(&adopt, json!({ "index": 0 })).await;
    assert_eq!((solution.title.as_str(), solution.votes.len()), ("Keep SQLite", 3));
    assert_eq!(again.id, solution.id);
    let page: ProblemDetail = ada.get(&format!("/problems/{problem}")).await;
    assert_eq!(page.solutions.iter().map(|s| &s.id).collect::<Vec<_>>(), [&solution.id]);
    let (status, _) = ada.refused(Method::POST, &adopt, json!({ "index": 7 })).await;
    assert!(status == 400 || status == 404, "{status}");
}

#[tokio::test]
async fn one_agent_answers_where_it_was_asked() {
    let models = Models::new(|call| Answer::Say(opinion(&call.model))).await;
    let server = Server::new().await;
    let ada = server.solo().await;
    let [alpha] = ada.hire(&models, ["Alpha"]).await;
    let problem = ada.problem("Which database?").await.summary.id;

    let root = ada.say(&problem, "A quiet message calls nobody.").await;
    assert_eq!(ada.conversation(&problem).await.len(), 1);

    let ask = json!({ "text": format!("<@{}> and here?", alpha.id), "threadId": root.id });
    let _: Message = ada.post(&format!("/problems/{problem}/messages"), ask).await;
    let answer = eventually("the answer in the thread", async || {
        ada.replies(&root.id).await.into_iter().find(|m| m.author_id == alpha.id && over(m))
    })
    .await;
    assert_eq!((answer.kind, answer.text), (MessageKind::Text, opinion("alpha")));
    assert_eq!(ada.conversation(&problem).await.len(), 1, "the main conversation stays as it was");
    assert_eq!(ada.status_of(&problem).await, ProblemStatus::Open);
    assert!(models.calls()[0].prompt.contains("A quiet message calls nobody."), "the agent reads the thread");
}

#[tokio::test]
async fn the_debate_goes_on_without_an_agent_that_fails() {
    let models = Models::new(silent).await;
    let server = Server::new().await;
    let ada = server.solo().await;
    let agents = ada.hire(&models, ["Alpha", "Beta", "Gamma"]).await;
    rounds(&ada, 2).await;
    let agreed = agreeing(&agents[..2]);
    models.now(move |call| if call.model == "gamma" { Answer::Fail(401) } else { agreed(call) });
    let problem = ada.problem("Which database?").await.summary.id;

    ada.say(&problem, "<@agents> SQLite or Postgres?").await;
    let id = card(&ada, &problem).await.id;
    let card = finished(&ada, &problem, &id).await;
    assert_eq!((card.status, card.text.as_str()), (MessageStatus::Done, "Keep SQLite."));

    let replies = ada.replies(&card.id).await;
    let gamma: Vec<_> = replies.iter().filter(|m| m.author_id == agents[2].id).collect();
    assert_eq!(gamma.len(), 1, "it is not asked again");
    assert_eq!(gamma[0].status, MessageStatus::Error);
    assert_eq!(gamma[0].error.as_ref().expect("a reason").code, "agent_signed_out");
}

#[tokio::test]
async fn an_unreadable_consensus_gives_the_last_positions() {
    let models =
        Models::new(|call| Answer::Say(if call.asks_for_consensus() { "Sorry.".into() } else { opinion(&call.model) }))
            .await;
    let server = Server::new().await;
    let ada = server.solo().await;
    ada.hire(&models, ["Alpha", "Beta"]).await;
    rounds(&ada, 1).await;
    let problem = ada.problem("Which database?").await.summary.id;

    ada.say(&problem, "<@agents> SQLite or Postgres?").await;
    let id = card(&ada, &problem).await.id;
    let consensus = finished(&ada, &problem, &id).await.debate.unwrap().consensus.expect("a consensus");
    assert_eq!((consensus.outcome, consensus.proposals.len()), (Outcome::Disagreement, 0));
    assert!(consensus.text.contains(&opinion("alpha")) && consensus.text.contains(&opinion("beta")));
}

#[tokio::test]
async fn stopping_hangs_up_and_retrying_starts_over() {
    let models = Models::new(silent).await;
    let server = Server::new().await;
    let ada = server.solo().await;
    let agents = ada.hire(&models, ["Alpha", "Beta"]).await;
    rounds(&ada, 1).await;
    let problem = ada.problem("Which database?").await.summary.id;

    // A whole debate, whose words are shown while they are written.
    let mut tab = ada.live().await;
    ada.say(&problem, "<@agents> SQLite or Postgres?").await;
    let first = card(&ada, &problem).await;
    let thread = tab.until("the first words", |event| match event {
        Event::Delta { thread_id, .. } => Some(thread_id),
        _ => None,
    });
    assert_eq!(thread.await.as_ref(), Some(&first.id));
    assert_eq!(ada.status_of(&problem).await, ProblemStatus::Debating);
    eventually("both are writing", async || (models.open() == 2).then_some(())).await;
    let retry = format!("/messages/{}/retry", first.id);
    assert_eq!(ada.refused(Method::POST, &retry, json!({})).await.0, 409, "it is still running");
    ada.done(&format!("/messages/{}/stop", first.id)).await;
    let stopped = finished(&ada, &problem, &first.id).await;
    assert_eq!((stopped.status, stopped.debate.unwrap().status), (MessageStatus::Stopped, DebateStatus::Stopped));
    eventually("both hung up", async || (models.open() == 0).then_some(())).await;
    assert_eq!(ada.status_of(&problem).await, ProblemStatus::Open);
    assert!(ada.replies(&first.id).await.iter().all(|m| m.status == MessageStatus::Stopped));

    models.now(agreeing(&agents));
    ada.done(&retry).await;
    let second = card(&ada, &problem).await;
    assert_ne!(second.id, first.id, "a new debate, the first one stays");
    assert_eq!(finished(&ada, &problem, &second.id).await.status, MessageStatus::Done);

    // A single answer is written again in the same message.
    models.now(silent);
    ada.say(&problem, &format!("<@{}> alone?", agents[0].id)).await;
    let answer = ada.conversation(&problem).await.pop().unwrap();
    eventually("it is writing", async || (models.open() == 1).then_some(())).await;
    ada.done(&format!("/messages/{}/stop", answer.id)).await;
    assert_eq!(finished(&ada, &problem, &answer.id).await.status, MessageStatus::Stopped);
    models.now(agreeing(&agents));
    ada.done(&format!("/messages/{}/retry", answer.id)).await;
    let done = eventually("the second try", async || {
        ada.conversation(&problem).await.into_iter().find(|m| m.id == answer.id && m.status == MessageStatus::Done)
    })
    .await;
    assert_eq!(done.text, opinion("alpha"));
}

#[tokio::test]
async fn a_question_gets_its_answer_even_when_the_tab_is_closed_at_once() {
    let models = Models::new(|call| Answer::Say(opinion(&call.model))).await;
    let server = Server::new().await;
    let ada = server.solo().await;
    let [alpha] = ada.hire(&models, ["Alpha"]).await;
    let host = server.url.strip_prefix("http://").unwrap();
    let body = json!({ "text": format!("<@{}> still there?", alpha.id) }).to_string();
    let mut kept = 0;
    for round in 0..5 {
        let problem = ada.problem("Which database?").await.summary.id;
        let request = format!(
            "POST /api/problems/{problem}/messages HTTP/1.1\r\nhost: {host}\r\ncontent-length: {}\r\n\r\n{body}",
            body.len()
        );
        for i in 0..25 {
            let mut socket = TcpStream::connect(host).await.unwrap();
            socket.write_all(request.as_bytes()).await.unwrap();
            // Closed at a different point of the work each time.
            sleep(Duration::from_micros(i * 100 + round * 20)).await;
        }
        kept += eventually("every question has its answer", async || {
            let conversation = ada.conversation(&problem).await;
            let questions = conversation.iter().filter(|m| m.author_kind == ActorKind::User).count();
            (conversation.iter().all(over) && conversation.len() == 2 * questions).then_some(questions)
        })
        .await;
    }
    assert!(kept > 0, "no request went through");
}

#[tokio::test]
async fn a_restart_in_the_middle_leaves_nothing_hanging() {
    let models = Models::new(silent).await;
    let server = Server::new().await;
    let ada = server.solo().await;
    let agents = ada.hire(&models, ["Alpha", "Beta"]).await;
    rounds(&ada, 1).await;
    let problem = ada.problem("Which database?").await.summary.id;
    ada.say(&problem, "<@agents> SQLite or Postgres?").await;
    let id = card(&ada, &problem).await.id;
    eventually("both are writing", async || (models.open() == 2).then_some(())).await;

    let recovered = server.after_power_cut().await;
    let mut tab = ada.live().await;
    let restarted = server.restart(Options::default()).await;
    within("open tabs are let go", async { while tab.next().await.is_some() {} }).await;
    eventually("the agents hung up", async || (models.open() == 0).then_some(())).await;

    models.now(agreeing(&agents));
    for server in [recovered, restarted] {
        let ada = server.visitor(); // No sign-in: whoever is on this machine is the owner.
        let card = ada.conversation(&problem).await.into_iter().find(|m| m.id == id).expect("the card is kept");
        assert!(over(&card) && card.status != MessageStatus::Done, "{:?}", card.status);
        assert!(ada.replies(&id).await.iter().all(over));
        assert_eq!(ada.status_of(&problem).await, ProblemStatus::Open);

        // The key sealed before the restart still opens the provider.
        ada.done(&format!("/messages/{id}/retry")).await;
        let again = eventually("the debate asked again", async || {
            ada.conversation(&problem)
                .await
                .into_iter()
                .find(|m| m.kind == MessageKind::Debate && m.id != id && over(m))
        })
        .await;
        assert_eq!(again.status, MessageStatus::Done);
    }
}

#[tokio::test]
async fn what_people_write_during_a_debate_is_read_in_the_next_round() {
    let models = Models::new(silent).await;
    let server = Server::new().await;
    let ada = server.solo().await;
    let agents = ada.hire(&models, ["Alpha", "Beta"]).await;
    rounds(&ada, 2).await;
    let problem = ada.problem("Which database?").await.summary.id;

    // Beta holds the first round until the person has spoken.
    let go = Arc::new(Notify::new());
    let (agreed, held) = (agreeing(&agents), Arc::clone(&go));
    let first = AtomicBool::new(true);
    models.now(move |call| match agreed(call) {
        Answer::Say(text) if call.model == "beta" && first.swap(false, Ordering::SeqCst) => {
            Answer::When(Arc::clone(&held), text)
        }
        answer => answer,
    });
    ada.say(&problem, "<@agents> SQLite or Postgres?").await;
    let id = card(&ada, &problem).await.id;
    let remark = json!({ "text": "We have no budget at all.", "threadId": id });
    let _: Message = ada.post(&format!("/problems/{problem}/messages"), remark).await;
    go.notify_one();
    finished(&ada, &problem, &id).await;
    let read: Vec<_> = models.calls().iter().map(|c| c.prompt.contains("no budget at all")).collect();
    assert_eq!(read, [false, false, true, true, true]);
}
