//! An agent writes a page.

use super::*;

const PAGE: &str = "Title: Why are deploys slow?\nIcon: 🐢\nPriority: high\nTags: infra\n---\n## What happens\n\nA deploy takes forty minutes, and nobody dares to start one after lunch.\n\n```json\n{ \"questions\": [{ \"question\": \"Same as #1?\", \"suggestions\": [\"Yes\", \"No\"] }], \"solutions\": [{ \"title\": \"Cache the build\" }] }\n```";
const TEXT: &str = "## What happens\n\nA deploy takes forty minutes, and nobody dares to start one after lunch.";

impl Stage {
    async fn blank(&self) -> String {
        self.store.create_problem(&self.user, ProblemPatch::default()).await.unwrap().summary.id
    }

    async fn order(&self, problem: &str, answer: &str) -> Result<Draft> {
        let answers = vec![DraftAnswer { question: "Who?".into(), answer: answer.into() }];
        let input = NewDraft {
            agent_id: self.ids["Claude"].clone(),
            prompt: "Deploys are slow".into(),
            solutions: answer.is_empty(),
            answers,
        };
        self.engine.draft(problem, &self.user, input).await
    }

    async fn drafted(&self, problem: &str) -> Draft {
        let over = async || self.store.draft(problem).await.unwrap().filter(|d| d.status != DraftStatus::Writing);
        self.until(over).await
    }
}

/// Word after word.
async fn type_out(call: Call, page: &str) -> Answer {
    for word in page.split_inclusive(' ') {
        let _ = call.sink.send(word.to_owned());
        sleep(Duration::from_millis(60)).await;
    }
    Ok(page.to_owned())
}

#[tokio::test(start_paused = true)]
async fn a_page_is_written_live_then_put_in_place() {
    let stage = Stage::new().await;
    let id = stage.blank().await;
    let prompts = Arc::new(Mutex::new(Vec::new()));
    let seen = Arc::clone(&prompts);
    stage.play(move |call| {
        seen.lock().unwrap().push(call.ask.prompt.clone());
        type_out(call, PAGE)
    });
    let mut events = stage.store.events();
    let start = stage.order(&id, "").await.unwrap();
    assert_eq!((start.status, start.text.as_str()), (DraftStatus::Writing, ""));
    assert_eq!(stage.order(&id, "").await.unwrap_err().note.code, "draft_running");
    let end = stage.drafted(&id).await;

    // A tab adds up the pieces: it only ever shows the page, from its beginning.
    let (mut shown, mut pieces, mut title) = (String::new(), 0, String::new());
    while let Ok(event) = events.try_recv() {
        match event {
            Event::Draft { draft: Some(draft), .. } if draft.status == DraftStatus::Writing => {
                assert!(draft.text.starts_with(&shown), "a save took text back");
                (shown, title) = (draft.text, draft.title);
            }
            Event::DraftDelta { text, .. } => {
                shown.push_str(&text);
                pieces += 1;
            }
            _ => continue,
        }
        assert!(TEXT.starts_with(&shown), "{shown}");
        assert!(shown.is_empty() || !title.is_empty(), "the title comes first");
    }
    assert!(pieces > 5 && shown == TEXT, "{pieces} pieces: {shown}");

    let problem = stage.store.problem(&id, &stage.user).await.unwrap();
    assert_eq!((problem.summary.title.as_str(), problem.summary.priority.as_str()), ("Why are deploys slow?", "high"));
    assert_eq!(problem.body["content"][0]["type"], "heading");
    let author = (problem.solutions[0].author_kind, &problem.solutions[0].author_id);
    assert_eq!(author, (ActorKind::Agent, &stage.ids["Claude"]));
    assert_eq!((end.status, end.text.as_str(), end.undoable), (DraftStatus::Done, "", true));
    assert_eq!(end.questions[0].question, format!("Same as [Pick the database](/p/{})?", stage.problem));

    stage.order(&id, "The ops team").await.expect("it can be asked at once");
    stage.drafted(&id).await;
    let prompts = prompts.lock().unwrap();
    assert!(prompts[0].contains("#1 Pick the database") && prompts[0].contains("\"solutions\""), "{}", prompts[0]);
    assert!(!prompts[0].contains("<answers>") && prompts[1].contains("Who?\nAda: The ops team"), "{}", prompts[1]);
    assert!(prompts[1].contains("nobody dares") && !prompts[1].contains("\"solutions\":"), "{}", prompts[1]);
}

#[tokio::test(start_paused = true)]
async fn what_was_written_survives_a_failure_and_a_stop() {
    let stage = Stage::new().await;
    let id = stage.blank().await;
    stage.play(|call| async move {
        call.sink.send(PAGE[..120].to_owned()).unwrap();
        failure("agent_overloaded")
    });
    stage.order(&id, "").await.unwrap();
    let end = stage.drafted(&id).await;
    assert_eq!((end.status, end.error.unwrap().code.as_str()), (DraftStatus::Error, "agent_overloaded"));
    assert!(end.text.starts_with("## What happens") && end.prompt == "Deploys are slow");

    stage.play(|_| async { Ok("I cannot help with that.".to_owned()) });
    stage.order(&id, "").await.unwrap();
    assert_eq!(stage.drafted(&id).await.error.unwrap().code, "draft_unreadable");
    assert_eq!(stage.store.problem_text(&id).await.unwrap(), "");

    stage.play(hang);
    stage.order(&id, "").await.unwrap();
    sleep(Duration::from_millis(50)).await;
    stage.engine.close_draft(&id).await.unwrap();
    let end = stage.drafted(&id).await;
    assert_eq!((end.status, end.error), (DraftStatus::Stopped, None));

    stage.order(&id, "").await.unwrap();
    stage.engine.shutdown().await;
    assert_eq!(stage.drafted(&id).await.error.unwrap().code, "server_restarted");
}

#[tokio::test(start_paused = true)]
async fn an_improvement_that_is_cut_leaves_the_page_and_its_questions() {
    let stage = Stage::new().await;
    let id = stage.blank().await;
    stage.play(|call| type_out(call, PAGE));
    stage.order(&id, "").await.unwrap();
    let first = stage.drafted(&id).await;
    stage.play(|call| async move {
        call.sink.send(PAGE.to_owned()).unwrap();
        failure("agent_overloaded")
    });
    stage.order(&id, "The ops team").await.unwrap();
    let failed = stage.drafted(&id).await;
    assert_eq!((failed.text.as_str(), &failed.questions), ("", &first.questions), "its answers can be sent again");
    stage.play(hang);
    stage.order(&id, "The ops team").await.unwrap();
    sleep(Duration::from_millis(50)).await;
    stage.engine.close_draft(&id).await.unwrap();
    let back = async || stage.store.draft(&id).await.unwrap().filter(|d| d.status == DraftStatus::Done);
    assert_eq!(stage.until(back).await, first);
}

#[tokio::test(start_paused = true)]
async fn a_page_takes_the_room_of_an_answer_and_ends_with_its_problem() {
    let stage = Stage::new().await;
    stage.play(hang);
    for _ in 0..3 {
        let id = stage.blank().await;
        stage.order(&id, "").await.unwrap();
    }
    let id = stage.blank().await;
    assert_eq!(stage.order(&id, "").await.unwrap_err().note.code, "too_many_requests");
    assert_eq!(stage.store.draft(&id).await.unwrap(), None);
    stage.enable("Claude", false).await;
    assert_eq!(stage.order(&id, "").await.unwrap_err().note.code, "agents_off");

    let busy = stage.store.problems(&stage.user).await.unwrap().into_iter().find(|p| p.busy).unwrap().id;
    stage.engine.stop_problem(&busy).await.unwrap();
    assert_eq!(stage.drafted(&busy).await.status, DraftStatus::Stopped);
}
