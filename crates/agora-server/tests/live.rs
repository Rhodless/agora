//! Two people at once.

mod common;

use agora_types::*;
use common::*;
use reqwest::Method;
use serde_json::json;

#[tokio::test]
async fn two_people_talk_live() {
    let server = Server::new().await;
    let ada = server.team().await;
    let ada_id = ada.get::<User>("/me").await.id;
    let (bob, bob_id) = server.colleague(&ada, "Bob", Role::Member).await;
    let problem = ada.problem("Where do we host?").await.summary.id;
    let (mut ada_tab, mut bob_tab) = (ada.live().await, bob.live().await);

    ada.send(Method::POST, "/typing", json!({ "problemId": problem })).await;
    let question = ada.say(&problem, &format!("What do you think, <@{bob_id}>?")).await;
    ada.say(&problem, "No hurry.").await;

    // Typing is shown to the others, a notification to its reader only.
    let personal = |events: Vec<Event>| -> Vec<Event> {
        events.into_iter().filter(|e| matches!(e, Event::Typing { .. } | Event::Notification { .. })).collect()
    };
    let typing = Event::Typing { problem_id: problem.clone(), thread_id: None, user_id: ada_id };
    assert_eq!(personal(ada_tab.before("No hurry.").await), []);
    assert_eq!(personal(bob_tab.before("No hurry.").await), [typing, Event::Notification { user_id: bob_id.clone() }]);

    let inbox: Vec<Notification> = bob.get("/notifications").await;
    assert_eq!(inbox.len(), 1);
    assert_eq!((inbox[0].kind, inbox[0].message_id.as_ref()), (NotificationKind::Mention, Some(&question.id)));
    assert_eq!(inbox[0].preview, "What do you think, @Bob?");
    let unread = async |who: &Person| who.get::<Vec<ProblemSummary>>("/problems").await[0].unread;
    assert!(unread(&bob).await && !unread(&ada).await);
    bob.send(Method::PUT, &format!("/problems/{problem}/read"), json!({})).await;
    assert!(!unread(&bob).await);
    assert!(bob.get::<Vec<Notification>>("/notifications").await[0].read_at.is_some());

    // Bob answers in a thread and reacts: Ada sees both, and is told about the answer.
    let answer = json!({ "text": "At home.", "threadId": question.id });
    let _: Message = bob.post(&format!("/problems/{problem}/messages"), answer).await;
    let reaction = format!("/messages/{}/reaction", question.id);
    for _ in 0..2 {
        let _: Message = bob.put(&reaction, json!({ "emoji": "👍", "on": true })).await; // As a proxy may do.
    }
    let root = ada_tab
        .until("the reaction", |event| match event {
            Event::Message { message } if !message.reactions.is_empty() => Some(message),
            _ => None,
        })
        .await;
    assert_eq!(root.reactions, [Reaction { emoji: "👍".into(), user_ids: vec![bob_id] }]);
    assert_eq!(root.thread.expect("a thread").count, 1);
    let inbox: Vec<Notification> = ada.get("/notifications").await;
    assert_eq!(inbox.iter().map(|n| n.kind).collect::<Vec<_>>(), [NotificationKind::Reply]);
    let back: Message = bob.put(&reaction, json!({ "emoji": "👍", "on": false })).await;
    assert_eq!(back.reactions, []);
}

#[tokio::test]
async fn nobody_overwrites_what_they_have_not_seen() {
    let server = Server::new().await;
    let ada = server.team().await;
    let (bob, _) = server.colleague(&ada, "Bob", Role::Member).await;
    let path = format!("/problems/{}", ada.problem("Where do we host?").await.summary.id);
    let page = |text: &str| {
        let body = json!({ "type": "doc", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": text }] }] });
        json!({ "body": body, "bodyText": text, "bodyVersion": 0 })
    };

    let body = format!("{path}/body");
    let saved: BodySaved = ada.put(&body, page("By Ada")).await;
    assert!(saved.body_version > 0);
    assert_eq!(bob.refused(Method::PUT, &body, page("By Bob")).await, (409, "page_changed".into()));

    let _: ProblemDetail = ada.patch(&path, json!({ "decision": "At home.", "seen": { "decision": "" } })).await;
    let stale = json!({ "decision": "In the cloud.", "seen": { "decision": "" } });
    assert_eq!(bob.refused(Method::PATCH, &path, stale).await, (409, "text_changed".into()));
    let after: ProblemDetail = bob.patch(&path, json!({ "priority": "high" })).await;
    assert_eq!(after.decision, "At home.", "another field is not in the way");
}
