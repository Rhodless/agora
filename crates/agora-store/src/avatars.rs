//! Pictures of people.

use std::hash::{DefaultHasher, Hash, Hasher};

use agora_types::{Event, User};
use rusqlite::OptionalExtension;

use crate::people::need_user;
use crate::{Error, Result, Store};

pub struct Avatar {
    /// Media type, read from the bytes themselves.
    pub kind: String,
    /// Changes with the picture.
    pub version: String,
    pub bytes: Vec<u8>,
}

/// Where the web app finds the picture. The version makes it a new address each time, so browsers can keep it.
pub(crate) fn address(user_id: &str, version: &str) -> String {
    format!("/api/avatars/{user_id}?v={version}")
}

impl Store {
    pub async fn avatar(&self, user_id: &str) -> Result<Option<Avatar>> {
        let id = user_id.to_owned();
        self.read(move |tx| {
            let query =
                "SELECT a.type, u.avatar, a.bytes FROM avatars a JOIN users u ON u.id = a.user_id WHERE u.id = ?1";
            let found = tx
                .prepare_cached(query)?
                .query_row([id], |r| Ok(Avatar { kind: r.get(0)?, version: r.get(1)?, bytes: r.get(2)? }));
            Ok(found.optional()?)
        })
        .await
    }

    /// `picture_unsupported` unless the bytes are those of a PNG, a JPEG or a WebP, whatever the sender says they are.
    pub async fn set_avatar(&self, user_id: &str, bytes: Vec<u8>) -> Result<User> {
        let kind = picture_type(&bytes).ok_or_else(|| Error::invalid("picture_unsupported"))?;
        let (id, version) = (user_id.to_owned(), version(&bytes));
        self.write(move |tx, events| {
            need_user(tx, &id)?;
            tx.execute("REPLACE INTO avatars (user_id, type, bytes) VALUES (?1, ?2, ?3)", (&id, kind, bytes))?;
            tx.execute("UPDATE users SET avatar = ?1 WHERE id = ?2", (version, &id))?;
            events.push(Event::Users);
            need_user(tx, &id)
        })
        .await
    }

    /// Back to the initial. Without a picture, nothing happens.
    pub async fn delete_avatar(&self, user_id: &str) -> Result<()> {
        let id = user_id.to_owned();
        self.write(move |tx, events| {
            if tx.execute("DELETE FROM avatars WHERE user_id = ?1", [&id])? > 0 {
                tx.execute("UPDATE users SET avatar = NULL WHERE id = ?1", [&id])?;
                events.push(Event::Users);
            }
            Ok(())
        })
        .await
    }
}

/// No SVG, which can hold a script, and no GIF, which moves.
fn picture_type(bytes: &[u8]) -> Option<&'static str> {
    match bytes {
        [0x89, b'P', b'N', b'G', b'\r', b'\n', 0x1a, b'\n', ..] => Some("image/png"),
        [0xff, 0xd8, 0xff, ..] => Some("image/jpeg"),
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => Some("image/webp"),
        _ => None,
    }
}

fn version(bytes: &[u8]) -> String {
    let mut hasher = DefaultHasher::new();
    bytes.hash(&mut hasher);
    format!("{:016x}", hasher.finish())
}

#[cfg(test)]
mod tests {
    use agora_types::{Role, UserStatus};

    use super::*;
    use crate::NewUser;

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\nfirst";
    const JPEG: &[u8] = b"\xff\xd8\xff\xe0second";

    async fn person(store: &Store, status: UserStatus) -> User {
        let user = NewUser {
            email: None,
            name: "Ada".into(),
            role: Role::Member,
            status,
            locale: None,
            owner: false,
            password_hash: None,
        };
        store.create_user(user).await.unwrap()
    }

    #[test]
    fn only_three_kinds_of_picture_are_known() {
        assert_eq!(picture_type(PNG), Some("image/png"));
        assert_eq!(picture_type(JPEG), Some("image/jpeg"));
        assert_eq!(picture_type(b"RIFF\x10\0\0\0WEBPVP8 "), Some("image/webp"));
        let others: [&[u8]; 7] = [
            b"",
            b"GIF89a",
            b"<svg xmlns=\"http://www.w3.org/2000/svg\"/>",
            b"<html><script>",
            b"RIFF\x10\0\0\0WAVE",
            b"\x89PNG",
            b" \xff\xd8\xff",
        ];
        for other in others {
            assert_eq!(picture_type(other), None, "{other:?}");
        }
    }

    #[tokio::test]
    async fn a_picture_comes_goes_and_tells_everyone() {
        let store = Store::memory().unwrap();
        let id = person(&store, UserStatus::Active).await.id;
        assert_eq!(store.user(&id).await.unwrap().unwrap().avatar, None);
        let mut events = store.events();

        let first = store.set_avatar(&id, PNG.into()).await.unwrap().avatar.unwrap();
        assert_eq!(events.try_recv().unwrap(), Event::Users);
        let kept = store.avatar(&id).await.unwrap().unwrap();
        assert_eq!((kept.kind.as_str(), kept.bytes.as_slice()), ("image/png", PNG));
        assert_eq!(first, format!("/api/avatars/{id}?v={}", kept.version));

        let second = store.set_avatar(&id, JPEG.into()).await.unwrap().avatar;
        assert_ne!(second.as_ref(), Some(&first), "a new picture has a new address");
        assert_eq!(store.users().await.unwrap()[0].avatar, second);
        assert_eq!(events.try_recv().unwrap(), Event::Users);

        let refused = store.set_avatar(&id, b"GIF89a".into()).await.unwrap_err();
        assert_eq!(refused.note.code, "picture_unsupported");
        assert_eq!(store.avatar(&id).await.unwrap().unwrap().bytes, JPEG, "the previous one stays");

        store.delete_avatar(&id).await.unwrap();
        assert_eq!(events.try_recv().unwrap(), Event::Users);
        assert!(store.avatar(&id).await.unwrap().is_none());
        assert_eq!(store.user(&id).await.unwrap().unwrap().avatar, None);
        store.delete_avatar(&id).await.unwrap();
        assert!(events.try_recv().is_err(), "nothing changed");
        assert_eq!(store.set_avatar("nobody", PNG.into()).await.unwrap_err().note.code, "user_not_found");
    }

    #[tokio::test]
    async fn a_picture_goes_away_with_its_person() {
        let store = Store::memory().unwrap();
        let id = person(&store, UserStatus::Invited).await.id;
        store.set_avatar(&id, PNG.into()).await.unwrap();
        store.delete_invited_user(&id).await.unwrap();
        let left = store.read(|tx| Ok(tx.query_row("SELECT count(*) FROM avatars", [], |r| r.get::<_, u32>(0))?));
        assert_eq!(left.await.unwrap(), 0);
    }

    #[tokio::test]
    async fn a_database_from_before_pictures_opens() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("agora.db");
        let old = rusqlite::Connection::open(&path).unwrap();
        old.execute_batch(include_str!("schema.sql")).unwrap();
        let insert = "INSERT INTO users (id, name, role, status, color, created_at) VALUES ('ana', 'Ana', 'member', 'active', 'blue', 0)";
        old.execute(insert, []).unwrap();
        old.pragma_update(None, "user_version", 1).unwrap();
        drop(old);

        let store = Store::open(&path).unwrap();
        let ana = store.user("ana").await.unwrap().unwrap();
        assert_eq!((ana.name.as_str(), ana.avatar), ("Ana", None));
        let address = store.set_avatar("ana", PNG.into()).await.unwrap().avatar;
        drop(store);
        let again = Store::open(&path).unwrap();
        assert_eq!(again.user("ana").await.unwrap().unwrap().avatar, address, "the migration runs once");
    }
}
