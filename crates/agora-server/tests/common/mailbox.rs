use std::sync::{Arc, Mutex};

use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};

use super::eventually;

/// A mail server that accepts everything and delivers nothing.
pub struct Mailbox {
    pub port: u16,
    letters: Arc<Mutex<Vec<Letter>>>,
}

#[derive(Clone, Debug, Default)]
pub struct Letter {
    pub to: String,
    pub text: String,
}

impl Mailbox {
    pub async fn new() -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let letters = Arc::default();
        let kept = Arc::clone(&letters);
        tokio::spawn(async move {
            while let Ok((socket, _)) = listener.accept().await {
                let kept = Arc::clone(&kept);
                tokio::spawn(async move { receive(socket, &kept).await });
            }
        });
        Self { port, letters }
    }

    /// The first letter to this address that holds what `pick` looks for. Letters are read once.
    pub async fn read<T>(&self, to: &str, pick: impl Fn(&str) -> Option<T>) -> T {
        eventually(&format!("a letter for {to}"), async || {
            let mut letters = self.letters.lock().unwrap();
            let at = letters.iter().position(|l| l.to == to && pick(&l.text).is_some())?;
            pick(&letters.remove(at).text)
        })
        .await
    }

    pub fn is_empty(&self) -> bool {
        self.letters.lock().unwrap().is_empty()
    }
}

async fn receive(socket: TcpStream, letters: &Mutex<Vec<Letter>>) -> std::io::Result<()> {
    let (reader, mut writer) = socket.into_split();
    let mut lines = BufReader::new(reader).lines();
    let mut letter = Letter::default();
    writer.write_all(b"220 mailbox.test\r\n").await?;
    while let Some(line) = lines.next_line().await? {
        let command = line.to_ascii_uppercase();
        let answer = if command.starts_with("EHLO") {
            "250-mailbox.test\r\n250 AUTH PLAIN LOGIN"
        } else if command.starts_with("AUTH") {
            "235 welcome"
        } else if command.starts_with("RCPT TO:") {
            letter.to = line.split(['<', '>']).nth(1).unwrap_or_default().to_owned();
            "250 ok"
        } else if command == "DATA" {
            writer.write_all(b"354 go on\r\n").await?;
            while let Some(line) = lines.next_line().await?.filter(|l| l != ".") {
                // Quoted-printable cuts long lines with a final `=`.
                match line.strip_suffix('=') {
                    Some(cut) => letter.text += cut,
                    None => letter.text += &format!("{line}\n"),
                }
            }
            letter.text = letter.text.replace("=3D", "=");
            letters.lock().unwrap().push(std::mem::take(&mut letter));
            "250 kept"
        } else if command == "QUIT" {
            writer.write_all(b"221 bye\r\n").await?;
            return Ok(());
        } else {
            "250 ok"
        };
        writer.write_all(format!("{answer}\r\n").as_bytes()).await?;
    }
    Ok(())
}
