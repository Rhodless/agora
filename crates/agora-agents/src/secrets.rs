use std::{fs, io, io::Write, path::Path};

use chacha20poly1305::{
    Key, KeyInit, XChaCha20Poly1305, XNonce,
    aead::{Aead, Generate},
};

/// Names the format, so that a later one can live next to it in the same database.
const PREFIX: &str = "v1:";
const NONCE: usize = 24;

/// Seals API keys and the mail password, so that a copy of the database gives nothing away.
#[derive(Clone)]
pub struct Secrets(XChaCha20Poly1305);

impl Secrets {
    /// Reads the key file, creating it (mode 0600) on first run.
    pub fn load_or_create(path: &Path) -> io::Result<Self> {
        if !path.try_exists()? {
            create(path)?;
        }
        // Read back even after creating it: when two servers start together, both use the file that won.
        let key = Key::try_from(fs::read(path)?.as_slice())
            .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "the key file must hold exactly 32 bytes"))?;
        Ok(Self(XChaCha20Poly1305::new(&key)))
    }

    /// A throwaway key, for tests.
    pub fn ephemeral() -> Self {
        Self(XChaCha20Poly1305::new(&Key::generate()))
    }

    pub fn seal(&self, clear: &str) -> String {
        let nonce = XNonce::generate();
        // Invariant: encryption only fails beyond 256 GB.
        let sealed = self.0.encrypt(&nonce, clear.as_bytes()).expect("a secret fits in memory");
        let hex: String = nonce.iter().chain(&sealed).map(|byte| format!("{byte:02x}")).collect();
        format!("{PREFIX}{hex}")
    }

    /// `None` when the value was sealed with another key.
    pub fn open(&self, sealed: &str) -> Option<String> {
        let bytes = unhex(sealed.strip_prefix(PREFIX)?)?;
        let (nonce, sealed) = bytes.split_at_checked(NONCE)?;
        let clear = self.0.decrypt(&XNonce::try_from(nonce).ok()?, sealed).ok()?;
        String::from_utf8(clear).ok()
    }
}

/// Written aside then moved into place: nobody ever sees half a key, and an existing one is never replaced.
fn create(path: &Path) -> io::Result<()> {
    let dir = path.parent().filter(|dir| !dir.as_os_str().is_empty()).unwrap_or(Path::new("."));
    fs::create_dir_all(dir)?;
    let mut file = tempfile::NamedTempFile::new_in(dir)?; // Created with mode 0600.
    file.write_all(&Key::generate())?;
    file.as_file().sync_all()?;
    match file.persist_noclobber(path) {
        Err(e) if e.error.kind() != io::ErrorKind::AlreadyExists => Err(e.error),
        _ => Ok(()),
    }
}

fn unhex(hex: &str) -> Option<Vec<u8>> {
    let digit = |c: &u8| char::from(*c).to_digit(16).and_then(|d| u8::try_from(d).ok());
    let (pairs, []) = hex.as_bytes().as_chunks::<2>() else { return None };
    pairs.iter().map(|[high, low]| Some(digit(high)? << 4 | digit(low)?)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_secret_opens_only_with_its_key_and_untouched() {
        let secrets = Secrets::ephemeral();
        let sealed = secrets.seal("sk-é");
        assert!(sealed.starts_with("v1:") && !sealed.contains("sk-"));
        assert_eq!(secrets.open(&sealed).as_deref(), Some("sk-é"));
        assert_ne!(secrets.seal("sk-é"), sealed, "every seal uses a new nonce");
        assert_eq!(Secrets::ephemeral().open(&sealed), None);

        let last = if sealed.ends_with('0') { "1" } else { "0" };
        let altered = format!("{}{last}", &sealed[..sealed.len() - 1]);
        for broken in [altered.as_str(), "", "v1:", "v1:zz", "v1:abc", "v1:é", "v2:00", "sk-clear"] {
            assert_eq!(secrets.open(broken), None, "{broken}");
        }
    }

    #[test]
    fn the_key_file_is_private_and_kept() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("data/key");
        let sealed = Secrets::load_or_create(&path).unwrap().seal("secret");
        assert_eq!(Secrets::load_or_create(&path).unwrap().open(&sealed).as_deref(), Some("secret"));
        assert_eq!(fs::read_dir(path.parent().unwrap()).unwrap().count(), 1, "no temporary file left");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        }
    }

    #[test]
    fn a_damaged_key_file_is_an_error_not_a_new_key() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("key");
        fs::write(&path, "short").unwrap();
        assert!(Secrets::load_or_create(&path).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"short");
    }

    #[test]
    fn servers_starting_together_share_one_key() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("key");
        let all: Vec<Secrets> = std::thread::scope(|scope| {
            let threads: Vec<_> = (0..8).map(|_| scope.spawn(|| Secrets::load_or_create(&path).unwrap())).collect();
            threads.into_iter().map(|t| t.join().unwrap()).collect()
        });
        let sealed = all[0].seal("secret");
        assert!(all.iter().all(|s| s.open(&sealed).is_some()));
    }
}
