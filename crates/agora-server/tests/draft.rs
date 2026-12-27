//! A page written by an agent, over HTTP.

mod common;

use agora_types::*;
use common::*;
use reqwest::Method;
use serde_json::json;

const PAGE: &str = "Title: Why are deploys slow?\n---\n## What happens\n\nForty minutes each.\n\n```json\n{ \"questions\": [], \"solutions\": [{ \"title\": \"Cache the build\" }] }\n```";

#[tokio::test]
async fn a_page_is_written_undone_and_survives_a_power_cut() {
    let models = Models::new(|_| Answer::Say(PAGE.into())).await;
    let server = Server::new().await;
    let ada = server.solo().await;
    let [alpha] = ada.hire(&models, ["Alpha"]).await;
    let problem = ada.problem("").await.summary.id;
    let path = format!("/problems/{problem}/draft");
    let ask = json!({ "agentId": alpha.id, "prompt": "Deploys are slow", "solutions": true });
    let over = async |person: &Person| {
        let page: ProblemDetail = person.get(&format!("/problems/{problem}")).await;
        page.draft.clone().filter(|draft| draft.status != DraftStatus::Writing).map(|draft| (page, draft))
    };

    let draft: Draft = ada.post(&path, &ask).await;
    assert_eq!((draft.status, draft.agent_id), (DraftStatus::Writing, alpha.id.clone()));
    let (page, draft) = eventually("the page is written", async || over(&ada).await).await;
    assert_eq!((page.summary.title.as_str(), page.solutions.len()), ("Why are deploys slow?", 1));
    assert!(draft.undoable);
    assert_eq!(ada.refused(Method::POST, &path, &ask).await, (409, "page_not_empty".into()));
    let page: ProblemDetail = ada.post(&format!("{path}/undo"), json!({})).await;
    assert_eq!((page.summary.title.as_str(), page.solutions.len(), page.draft), ("", 0, None));

    models.now(|_| Answer::Hang("Title: Why are deploys slow?\n---\n## What happens\n\nForty minutes"));
    let _: Draft = ada.post(&path, &ask).await;
    eventually("some of it is saved", async || {
        let page: ProblemDetail = ada.get(&format!("/problems/{problem}")).await;
        page.draft.filter(|draft| draft.text.contains("Forty"))
    })
    .await;
    let other = server.after_power_cut().await;
    let bob = Person { url: other.url.clone(), ..ada.clone() };
    let (_, draft) = eventually("the draft is marked as cut", async || over(&bob).await).await;
    assert_eq!((draft.status, draft.error), (DraftStatus::Error, Some(Note::new("server_restarted"))));
    assert_eq!((draft.title.as_str(), draft.prompt.as_str()), ("Why are deploys slow?", "Deploys are slow"));
    assert!(draft.text.starts_with("## What happens"));

    ada.delete(&path).await;
    let (_, draft) = eventually("the agent stops", async || over(&ada).await).await;
    assert_eq!(draft.status, DraftStatus::Stopped);
    eventually("it hangs up", async || (models.open() == 0).then_some(())).await;
    ada.delete(&path).await;
    assert_eq!(ada.get::<ProblemDetail>(&format!("/problems/{problem}")).await.draft, None);
}
