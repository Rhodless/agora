//! Statuses and priorities of the workspace. People see the status, the rules of Agora only look at its kind.

use std::collections::HashMap;

use agora_types::*;
use rusqlite::{Connection, OptionalExtension, Row, Transaction, params};
use serde::Deserialize;

use crate::people::{COLORS, clean_name};
use crate::text::{fold, limited};
use crate::{Error, Result, Store, new_id, now, row, settings};

const MAX_STATUSES: usize = 30;
const MAX_PRIORITIES: usize = 12;
const MAX_NAME: usize = 40;

/// Words of the built-in ones, from the catalogs the web app reads.
#[derive(Deserialize)]
struct Words {
    status: HashMap<String, String>,
    priority: HashMap<String, String>,
}

/// What people choose for a status as for a priority. `None` leaves it alone.
struct Look {
    name: Option<Option<String>>,
    color: Option<String>,
    icon: Option<String>,
}

impl Store {
    /// As stored: the name of a built-in one never renamed is `null`.
    pub async fn labels(&self) -> Result<Labels> {
        self.read(|tx| list(tx)).await
    }

    /// Every name filled in, the built-in ones in the language of the workspace: for agents and tools.
    pub async fn named_labels(&self) -> Result<Labels> {
        self.read(|tx| {
            let words = words(tx)?;
            let mut labels = list(tx)?;
            for status in &mut labels.statuses {
                status.name = Some(shown(&status.id, &status.name, &words.status).to_owned());
            }
            for priority in &mut labels.priorities {
                priority.name = Some(shown(&priority.id, &priority.name, &words.priority).to_owned());
            }
            Ok(labels)
        })
        .await
    }

    pub async fn create_status(&self, NewStatus { name, kind, color, icon }: NewStatus) -> Result<Status> {
        self.write(move |tx, events| {
            let mut all = list(tx)?.statuses;
            if all.len() >= MAX_STATUSES {
                return Err(Error::conflict("too_many_statuses").with("max", MAX_STATUSES));
            }
            let words = words(tx)?.status;
            let id = new_id();
            let look = Look { name: Some(Some(name)), color: Some(color), icon: Some(icon) };
            let look = look.checked(&id, &words, all.iter().map(|s| shown(&s.id, &s.name, &words)))?;
            all.push(Status {
                id: id.clone(),
                name: look.name.flatten(),
                kind,
                color: look.color.unwrap_or_default(),
                icon: look.icon.unwrap_or_default(),
                position: 0,
                count: 0,
            });
            save_statuses(tx, events, &mut all)?;
            status(tx, &id)
        })
        .await
    }

    pub async fn patch_status(&self, id: &str, patch: StatusPatch) -> Result<Status> {
        let id = id.to_owned();
        self.write(move |tx, events| {
            let mut all = list(tx)?.statuses;
            let at = all.iter().position(|s| s.id == id).ok_or_else(no_status)?;
            let before = all.remove(at);
            let words = words(tx)?.status;
            let look = Look { name: patch.name, color: patch.color, icon: patch.icon };
            let look = look.checked(&id, &words, all.iter().map(|s| shown(&s.id, &s.name, &words)))?;
            let next = Status {
                name: look.name.unwrap_or(before.name),
                kind: patch.kind.unwrap_or(before.kind),
                color: look.color.unwrap_or(before.color),
                icon: look.icon.unwrap_or(before.icon),
                ..before
            };
            let mut place = patch.position.map(|p| p as usize);
            if next.kind != before.kind {
                move_problems(tx, events, &id, &next)?;
                place = place.or(Some(all.len()));
            }
            all.insert(place.unwrap_or(at).min(all.len()), next);
            save_statuses(tx, events, &mut all)?;
            status(tx, &id)
        })
        .await
    }

    /// `move_to`: where its problems go. Required as soon as one has it, archived ones included.
    pub async fn delete_status(&self, id: &str, move_to: Option<String>) -> Result<()> {
        let id = id.to_owned();
        self.write(move |tx, events| {
            let mut all = list(tx)?.statuses;
            let gone = all.remove(all.iter().position(|s| s.id == id).ok_or_else(no_status)?);
            // First: it may refuse, and no choice of a replacement changes that.
            save_statuses(tx, events, &mut all)?;
            match move_to {
                Some(to) => move_problems(tx, events, &id, all.iter().find(|s| s.id == to).ok_or_else(no_status)?),
                None if gone.count > 0 => Err(in_use(gone.count)),
                None => Ok(()),
            }
        })
        .await
    }

    pub async fn create_priority(&self, NewPriority { name, color, icon }: NewPriority) -> Result<Priority> {
        self.write(move |tx, events| {
            let mut all = list(tx)?.priorities;
            if all.len() >= MAX_PRIORITIES {
                return Err(Error::conflict("too_many_priorities").with("max", MAX_PRIORITIES));
            }
            let words = words(tx)?.priority;
            let id = new_id();
            let look = Look { name: Some(Some(name)), color: Some(color), icon: Some(icon) };
            let look = look.checked(&id, &words, all.iter().map(|p| shown(&p.id, &p.name, &words)))?;
            all.push(Priority {
                id: id.clone(),
                name: look.name.flatten(),
                color: look.color.unwrap_or_default(),
                icon: look.icon.unwrap_or_default(),
                position: 0,
                default: false,
                count: 0,
            });
            save_priorities(tx, events, &all)?;
            priority(tx, &id)
        })
        .await
    }

    pub async fn patch_priority(&self, id: &str, patch: PriorityPatch) -> Result<Priority> {
        let id = id.to_owned();
        self.write(move |tx, events| {
            let mut all = list(tx)?.priorities;
            let at = all.iter().position(|p| p.id == id).ok_or_else(no_priority)?;
            let before = all.remove(at);
            let words = words(tx)?.priority;
            let look = Look { name: patch.name, color: patch.color, icon: patch.icon };
            let look = look.checked(&id, &words, all.iter().map(|p| shown(&p.id, &p.name, &words)))?;
            let chosen = patch.default == Some(true);
            if chosen {
                all.iter_mut().for_each(|p| p.default = false);
            }
            let next = Priority {
                name: look.name.unwrap_or(before.name),
                color: look.color.unwrap_or(before.color),
                icon: look.icon.unwrap_or(before.icon),
                default: chosen || before.default,
                ..before
            };
            all.insert(patch.position.map_or(at, |p| p as usize).min(all.len()), next);
            save_priorities(tx, events, &all)?;
            priority(tx, &id)
        })
        .await
    }

    /// `move_to`: where its problems go. Required as soon as one has it, archived ones included. If new problems took the
    /// deleted one, they take this one too, or else its neighbor.
    pub async fn delete_priority(&self, id: &str, move_to: Option<String>) -> Result<()> {
        let id = id.to_owned();
        self.write(move |tx, events| {
            let mut all = list(tx)?.priorities;
            let at = all.iter().position(|p| p.id == id).ok_or_else(no_priority)?;
            let gone = all.remove(at);
            if all.is_empty() {
                return Err(Error::conflict("last_priority"));
            }
            let heir = match &move_to {
                Some(to) => all.iter().position(|p| p.id == *to).ok_or_else(no_priority)?,
                None if gone.count > 0 => return Err(in_use(gone.count)),
                None => at.min(all.len() - 1),
            };
            if gone.count > 0 {
                tx.execute("UPDATE problems SET priority = ? WHERE priority = ?", [&all[heir].id, &id])?;
                events.push(Event::Problems);
            }
            all[heir].default |= gone.default;
            save_priorities(tx, events, &all)
        })
        .await
    }
}

impl Look {
    /// `others`: every other name of the list, as people read it.
    fn checked<'a>(
        self,
        id: &str,
        words: &HashMap<String, String>,
        mut others: impl Iterator<Item = &'a str>,
    ) -> Result<Self> {
        let name = self.name.map(|name| {
            let own = words.get(id);
            let name = match name.or_else(|| own.cloned()) {
                Some(name) => name.split_whitespace().collect::<Vec<_>>().join(" "),
                None => return Err(Error::invalid("name_required")),
            };
            let name = clean_name(&limited(&name, MAX_NAME, "name_too_long")?)?;
            // Compared as tools do when they call a label by its name: it must lead to one only.
            if others.any(|other| fold(other) == fold(&name)) {
                return Err(Error::conflict("label_name_taken").with("name", name));
            }
            // Its own words typed again: everyone reads them in their language, as before.
            Ok(Some(name).filter(|name| Some(name) != own))
        });
        if self.color.as_deref().is_some_and(|c| !COLORS.contains(&c)) {
            return Err(Error::invalid("color_unknown"));
        }
        let icon = self.icon.map(|icon| limited(icon.trim(), 32, "text_too_long"));
        Ok(Self { name: name.transpose()?, color: self.color, icon: icon.transpose()? })
    }
}

fn no_status() -> Error {
    Error::not_found("status_not_found")
}

fn no_priority() -> Error {
    Error::not_found("priority_not_found")
}

fn in_use(count: u32) -> Error {
    Error::conflict("label_in_use").with("count", count)
}

/// Replaces the list, in the order given inside each kind. Refused when a stage Agora cannot do without is empty.
fn save_statuses(tx: &Transaction<'_>, events: &mut Vec<Event>, all: &mut [Status]) -> Result<()> {
    for (kind, code) in [(StatusKind::Open, "last_open_status"), (StatusKind::Decided, "last_decided_status")] {
        if !all.iter().any(|s| s.kind == kind) {
            return Err(Error::conflict(code));
        }
    }
    all.sort_by_key(|s| s.kind);
    tx.execute("DELETE FROM statuses", [])?;
    let mut insert =
        tx.prepare("INSERT INTO statuses (id, name, kind, color, icon, position) VALUES (?, ?, ?, ?, ?, ?)")?;
    for (position, s) in (0_u32..).zip(all) {
        insert.execute(params![s.id, s.name, s.kind.as_str(), s.color, s.icon, position])?;
    }
    events.push(Event::Labels);
    Ok(())
}

/// Replaces the list, in the order given.
fn save_priorities(tx: &Transaction<'_>, events: &mut Vec<Event>, all: &[Priority]) -> Result<()> {
    tx.execute("DELETE FROM priorities", [])?;
    let mut insert =
        tx.prepare("INSERT INTO priorities (id, name, color, icon, position, is_default) VALUES (?, ?, ?, ?, ?, ?)")?;
    for (position, p) in (0_u32..).zip(all) {
        insert.execute(params![p.id, p.name, p.color, p.icon, position, p.default])?;
    }
    events.push(Event::Labels);
    Ok(())
}

/// Gives the status `to` to the problems that have `from`, and keeps the date of their decision in step. The date of
/// their last change stays: nobody worked on them.
fn move_problems(tx: &Transaction<'_>, events: &mut Vec<Event>, from: &str, to: &Status) -> Result<()> {
    let moved = tx.execute(
        "UPDATE problems SET status = ?, decided_at = iif(?, coalesce(decided_at, ?), NULL) WHERE status = ?",
        params![to.id, to.kind == StatusKind::Decided, now(), from],
    )?;
    if moved > 0 {
        events.push(Event::Problems);
    }
    Ok(())
}

/// The status a problem takes when Agora moves it to this stage. `None`: the workspace has none, it stays where it is.
pub(crate) fn first_of(db: &Connection, kind: StatusKind) -> Result<Option<String>> {
    let mut query = db.prepare_cached("SELECT id FROM statuses WHERE kind = ? ORDER BY position LIMIT 1")?;
    Ok(query.query_row([kind.as_str()], |r| r.get(0)).optional()?)
}

pub(crate) fn kind_of(db: &Connection, status: &str) -> Result<StatusKind> {
    let mut query = db.prepare_cached("SELECT kind FROM statuses WHERE id = ?")?;
    let kind = query.query_row([status], |r| row::text(r, "kind")).optional()?;
    kind.ok_or_else(no_status)
}

pub(crate) fn require_priority(db: &Connection, id: &str) -> Result<()> {
    if db.prepare_cached("SELECT 1 FROM priorities WHERE id = ?")?.exists([id])? { Ok(()) } else { Err(no_priority()) }
}

fn list(db: &Connection) -> Result<Labels> {
    let mut statuses = db.prepare_cached(
        "SELECT *, (SELECT count(*) FROM problems p WHERE p.status = s.id) AS count FROM statuses s ORDER BY position",
    )?;
    let mut priorities = db.prepare_cached(
        "SELECT *, (SELECT count(*) FROM problems p WHERE p.priority = l.id) AS count FROM priorities l ORDER BY position",
    )?;
    Ok(Labels {
        statuses: statuses.query_map([], read_status)?.collect::<rusqlite::Result<_>>()?,
        priorities: priorities.query_map([], read_priority)?.collect::<rusqlite::Result<_>>()?,
    })
}

fn status(db: &Connection, id: &str) -> Result<Status> {
    list(db)?.statuses.into_iter().find(|s| s.id == id).ok_or_else(no_status)
}

fn priority(db: &Connection, id: &str) -> Result<Priority> {
    list(db)?.priorities.into_iter().find(|p| p.id == id).ok_or_else(no_priority)
}

fn read_status(row: &Row<'_>) -> rusqlite::Result<Status> {
    Ok(Status {
        id: row.get("id")?,
        name: row.get("name")?,
        kind: row::text(row, "kind")?,
        color: row.get("color")?,
        icon: row.get("icon")?,
        position: row.get("position")?,
        count: row.get("count")?,
    })
}

fn read_priority(row: &Row<'_>) -> rusqlite::Result<Priority> {
    Ok(Priority {
        id: row.get("id")?,
        name: row.get("name")?,
        color: row.get("color")?,
        icon: row.get("icon")?,
        position: row.get("position")?,
        default: row.get("is_default")?,
        count: row.get("count")?,
    })
}

/// The name people read in the language of the workspace.
fn shown<'a>(id: &'a str, name: &'a Option<String>, words: &'a HashMap<String, String>) -> &'a str {
    name.as_ref().or_else(|| words.get(id)).map_or(id, String::as_str)
}

/// In the language of the workspace.
fn words(tx: &Transaction<'_>) -> Result<Words> {
    macro_rules! common {
        ($locale:literal) => {
            include_str!(concat!("../../../web/messages/", $locale, "/common.json"))
        };
    }
    let catalog = match settings::settings(tx)?.locale {
        Locale::En => common!("en"),
        Locale::Fr => common!("fr"),
        Locale::Es => common!("es"),
        Locale::De => common!("de"),
        Locale::It => common!("it"),
        Locale::Pt => common!("pt"),
        Locale::Ja => common!("ja"),
        Locale::Zh => common!("zh"),
    };
    Ok(serde_json::from_str(catalog).expect("common.json names every built-in status and priority"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::problems::tests::{problem, store, user};

    fn code<T>(result: Result<T>) -> String {
        result.err().expect("a failure").note.code
    }

    fn new_status(name: &str, kind: StatusKind) -> NewStatus {
        NewStatus { name: name.to_owned(), kind, color: "pink".to_owned(), icon: "rocket".to_owned() }
    }

    fn new_priority(name: &str) -> NewPriority {
        NewPriority { name: name.to_owned(), color: "pink".to_owned(), icon: String::new() }
    }

    fn named(name: &str) -> StatusPatch {
        StatusPatch { name: Some(Some(name.to_owned())), ..Default::default() }
    }

    fn of_kind(kind: StatusKind) -> StatusPatch {
        StatusPatch { kind: Some(kind), ..Default::default() }
    }

    fn at(position: u32) -> StatusPatch {
        StatusPatch { position: Some(position), ..Default::default() }
    }

    /// Names in order, and the positions behind them are always 0, 1, 2…
    async fn statuses(store: &Store) -> Vec<String> {
        let all = store.named_labels().await.unwrap().statuses;
        assert!(all.iter().map(|s| s.position).eq(0..all.len() as u32));
        all.into_iter().filter_map(|s| s.name).collect()
    }

    /// Names in order, the default one with a star.
    async fn priorities(store: &Store) -> Vec<String> {
        let all = store.named_labels().await.unwrap().priorities;
        assert!(all.iter().map(|p| p.position).eq(0..all.len() as u32));
        assert_eq!(all.iter().filter(|p| p.default).count(), 1);
        all.into_iter().map(|p| p.name.unwrap() + if p.default { "*" } else { "" }).collect()
    }

    async fn set_status(store: &Store, problem: &str, status: &str) -> ProblemDetail {
        let patch = ProblemPatch { status: Some(status.to_owned()), ..Default::default() };
        store.patch_problem(problem, "ana", patch).await.unwrap()
    }

    #[tokio::test]
    async fn the_built_in_ones_are_named_in_every_language() {
        let store = Store::memory().unwrap();
        let labels = store.labels().await.unwrap();
        let ids: Vec<_> = labels.statuses.iter().map(|s| s.id.as_str()).collect();
        assert_eq!(ids, StatusKind::ALL.iter().map(|kind| kind.as_str()).collect::<Vec<_>>());
        assert_eq!(labels.priorities.iter().find(|p| p.default).unwrap().id, "medium");
        for locale in Locale::ALL {
            store.patch_settings(SettingsPatch { locale: Some(*locale), ..Default::default() }).await.unwrap();
            let named = store.named_labels().await.unwrap();
            assert!(
                named.statuses.iter().all(|s| s.name.is_some()) && named.priorities.iter().all(|p| p.name.is_some())
            );
        }
    }

    #[tokio::test]
    async fn statuses_stay_grouped_by_stage() {
        let store = store().await;
        let triage = store.create_status(new_status("  To   triage ", StatusKind::Open)).await.unwrap();
        assert_eq!((triage.name.as_deref(), triage.position, triage.count), (Some("To triage"), 1, 0));
        let expected = ["Open", "To triage", "Debating", "To decide", "Decided", "Dropped"];
        assert_eq!(statuses(&store).await, expected);

        // Inside its stage, wherever it is dropped.
        assert_eq!(store.patch_status(&triage.id, at(0)).await.unwrap().position, 0);
        assert_eq!(store.patch_status(&triage.id, at(99)).await.unwrap().position, 1);
        // Another stage: at its end, or where it is dropped.
        assert_eq!(store.patch_status(&triage.id, of_kind(StatusKind::Decided)).await.unwrap().position, 4);
        let first = StatusPatch { position: Some(3), ..of_kind(StatusKind::Decided) };
        store.patch_status(&triage.id, of_kind(StatusKind::Dropped)).await.unwrap();
        assert_eq!(store.patch_status(&triage.id, first).await.unwrap().position, 3);
        assert_eq!(statuses(&store).await, ["Open", "Debating", "To decide", "To triage", "Decided", "Dropped"]);
        // Nothing else moves with a new name.
        assert_eq!(store.patch_status(&triage.id, named("Shipped")).await.unwrap().position, 3);
    }

    #[tokio::test]
    async fn a_name_leads_to_one_status() {
        let store = store().await;
        let id = store.create_status(new_status("Écarté", StatusKind::Dropped)).await.unwrap().id;
        assert_eq!(code(store.create_status(new_status(" ", StatusKind::Open)).await), "name_required");
        assert_eq!(code(store.create_status(new_status(&"é".repeat(41), StatusKind::Open)).await), "name_too_long");
        // Built-in names count, in the language of the workspace.
        for taken in ["ecarte", "OPEN", "to  decide"] {
            let refused = store.create_status(new_status(taken, StatusKind::Open)).await;
            assert_eq!(code(refused), "label_name_taken", "{taken}");
        }
        assert_eq!(store.patch_status(&id, named("ÉCARTÉ")).await.unwrap().name.as_deref(), Some("ÉCARTÉ"));
        let words_back = StatusPatch { name: Some(None), ..Default::default() };
        assert_eq!(code(store.patch_status(&id, words_back.clone()).await), "name_required");

        // A built-in one gets its words back, typed or not, unless another one took them.
        assert_eq!(store.patch_status("open", named("Ideas")).await.unwrap().name.as_deref(), Some("Ideas"));
        assert_eq!(store.patch_status("open", named("Open")).await.unwrap().name, None);
        store.patch_status("open", named("Ideas")).await.unwrap();
        store.patch_status(&id, named("open")).await.unwrap();
        assert_eq!(code(store.patch_status("open", words_back).await), "label_name_taken");

        let odd = StatusPatch { color: Some("teal".to_owned()), ..Default::default() };
        assert_eq!(code(store.patch_status(&id, odd).await), "color_unknown");
        let odd = StatusPatch { icon: Some("x".repeat(33)), ..Default::default() };
        assert_eq!(code(store.patch_status(&id, odd).await), "text_too_long");
        assert_eq!(code(store.patch_status("nope", at(0)).await), "status_not_found");
    }

    #[tokio::test]
    async fn problems_start_and_end_somewhere() {
        let store = store().await;
        assert_eq!(code(store.delete_status("open", Some("dropped".into())).await), "last_open_status");
        assert_eq!(code(store.patch_status("open", of_kind(StatusKind::Dropped)).await), "last_open_status");
        assert_eq!(code(store.delete_status("decided", None).await), "last_decided_status");
        assert_eq!(code(store.patch_status("decided", of_kind(StatusKind::Open)).await), "last_decided_status");
        for i in 5..MAX_STATUSES {
            store.create_status(new_status(&format!("Status {i}"), StatusKind::Open)).await.unwrap();
        }
        assert_eq!(code(store.create_status(new_status("One more", StatusKind::Open)).await), "too_many_statuses");
    }

    #[tokio::test]
    async fn a_deleted_status_leaves_no_problem_behind() {
        let store = store().await;
        let (kept, archived) = (problem(&store).await, problem(&store).await);
        set_status(&store, &kept, "to_decide").await;
        set_status(&store, &archived, "to_decide").await;
        store.archive_problem(&archived, &user("ana", Role::Member)).await.unwrap();
        let updated_at = store.problem(&kept, "ana").await.unwrap().summary.updated_at;

        let refused = store.delete_status("to_decide", None).await.unwrap_err();
        assert_eq!((refused.note.code.as_str(), refused.note.params["count"].as_str()), ("label_in_use", "2"));
        for nowhere in ["to_decide", "nope"] {
            assert_eq!(code(store.delete_status("to_decide", Some(nowhere.into())).await), "status_not_found");
        }
        let mut events = store.events();
        store.delete_status("to_decide", Some("decided".into())).await.unwrap();
        assert_eq!((events.try_recv().unwrap(), events.try_recv().unwrap()), (Event::Labels, Event::Problems));
        assert_eq!(statuses(&store).await, ["Open", "Debating", "Decided", "Dropped"]);
        for id in [&kept, &archived] {
            let moved = store.problem(id, "ana").await.unwrap();
            assert!(moved.summary.status == "decided" && moved.decided_at.is_some());
        }
        assert_eq!(store.problem(&kept, "ana").await.unwrap().summary.updated_at, updated_at, "nobody worked on it");
        assert_eq!(store.labels().await.unwrap().statuses[2].count, 2);

        // An unused one goes without a question.
        store.delete_status("debating", None).await.unwrap();
        assert_eq!(events.try_recv().unwrap(), Event::Labels);
        assert!(events.try_recv().is_err());
    }

    #[tokio::test]
    async fn the_date_of_a_decision_follows_the_stage() {
        let store = store().await;
        let id = problem(&store).await;
        let shipped = store.create_status(new_status("Shipped", StatusKind::Decided)).await.unwrap().id;
        let decided_at = set_status(&store, &id, "decided").await.decided_at;
        assert!(decided_at.is_some());
        assert_eq!(set_status(&store, &id, &shipped).await.decided_at, decided_at, "decided once");
        store.patch_status(&shipped, of_kind(StatusKind::Dropped)).await.unwrap();
        assert_eq!(store.problem(&id, "ana").await.unwrap().decided_at, None);
        store.patch_status(&shipped, of_kind(StatusKind::Decided)).await.unwrap();
        assert!(store.problem(&id, "ana").await.unwrap().decided_at.is_some());
    }

    #[tokio::test]
    async fn agora_moves_problems_by_stage() {
        let store = store().await;
        let triage = store.create_status(new_status("To triage", StatusKind::Open)).await.unwrap().id;
        store.patch_status(&triage, at(0)).await.unwrap();
        let id = problem(&store).await;
        let status = async || store.problem(&id, "ana").await.unwrap().summary.status;
        assert_eq!(status().await, triage, "a new problem takes the first of its stage");

        store.delete_status("debating", None).await.unwrap();
        store.move_status(&id, &[StatusKind::Open], StatusKind::Debating).await.unwrap();
        assert_eq!(status().await, triage, "no such stage here: it stays where it is");

        let review = store.create_status(new_status("Review", StatusKind::ToDecide)).await.unwrap().id;
        store.patch_status(&review, at(2)).await.unwrap();
        set_status(&store, &id, "open").await;
        store.move_status(&id, &[StatusKind::Open, StatusKind::Debating], StatusKind::ToDecide).await.unwrap();
        assert_eq!(status().await, review, "from any status of the stage, to the first of the next");
    }

    #[tokio::test]
    async fn one_priority_is_always_the_default() {
        let store = store().await;
        let first = problem(&store).await;
        assert_eq!(priorities(&store).await, ["Urgent", "High", "Medium*", "Low"]);
        let someday = store.create_priority(new_priority("Someday")).await.unwrap();
        assert_eq!((someday.position, someday.default), (4, false));
        assert_eq!(code(store.create_priority(new_priority("LOW")).await), "label_name_taken");

        let patch = PriorityPatch { default: Some(true), position: Some(0), ..Default::default() };
        store.patch_priority(&someday.id, patch).await.unwrap();
        assert_eq!(priorities(&store).await, ["Someday*", "Urgent", "High", "Medium", "Low"]);
        let not_this_way = PriorityPatch { default: Some(false), ..Default::default() };
        assert!(store.patch_priority(&someday.id, not_this_way).await.unwrap().default);
        let second = problem(&store).await;

        let priority = async |id: &str| store.problem(id, "ana").await.unwrap().summary.priority;
        assert_eq!((priority(&first).await, priority(&second).await), ("medium".to_owned(), someday.id.clone()));
        let refused = store.delete_priority(&someday.id, None).await.unwrap_err();
        assert_eq!((refused.note.code.as_str(), refused.note.params["count"].as_str()), ("label_in_use", "1"));
        assert_eq!(code(store.delete_priority(&someday.id, Some("nope".into())).await), "priority_not_found");
        store.delete_priority(&someday.id, Some("high".into())).await.unwrap();
        assert_eq!(priority(&second).await, "high");
        assert_eq!(priorities(&store).await, ["Urgent", "High*", "Medium", "Low"]);

        store.delete_priority("low", None).await.unwrap();
        store.delete_priority("high", Some("medium".into())).await.unwrap();
        store.delete_priority("urgent", None).await.unwrap();
        assert_eq!(priorities(&store).await, ["Medium*"]);
        assert_eq!(code(store.delete_priority("medium", None).await), "last_priority");
        for i in 1..MAX_PRIORITIES {
            store.create_priority(new_priority(&format!("Priority {i}"))).await.unwrap();
        }
        assert_eq!(code(store.create_priority(new_priority("One more")).await), "too_many_priorities");
        assert_eq!(code(store.patch_priority("urgent", PriorityPatch::default()).await), "priority_not_found");
    }

    #[tokio::test]
    async fn the_default_goes_to_the_neighbor_of_a_deleted_one() {
        let store = store().await;
        store.delete_priority("medium", None).await.unwrap();
        assert_eq!(priorities(&store).await, ["Urgent", "High", "Low*"]);
        store.delete_priority("low", None).await.unwrap();
        assert_eq!(priorities(&store).await, ["Urgent", "High*"]);
    }
}
