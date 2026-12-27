//! Reads an answer as it is written: server-sent events, whatever the vendor puts in them.

use std::time::Duration;

use agora_types::Note;
use reqwest::{Response, Url};
use serde_json::Value;
use tokio::time::timeout;

use super::failed;
use crate::{AgentError, TextSink};

/// Longest silence. Generous: most APIs send nothing while the model thinks.
pub(super) const IDLE: Duration = Duration::from_secs(600);
/// What may follow the end of the answer: sources, token counts.
const GRACE: Duration = Duration::from_secs(2);
const MAX_TEXT: usize = 200_000;
const MAX_STREAM: usize = 60_000_000;

/// The answer being written. Every piece goes to the reader at once.
pub(super) struct Answer {
    text: String,
    sink: TextSink,
    paused: bool,
    finished: bool,
    sources: Vec<(String, Url)>,
}

impl Answer {
    fn new(sink: TextSink) -> Self {
        Self { text: String::new(), sink, paused: false, finished: false, sources: Vec::new() }
    }

    pub fn say(&mut self, piece: &str) {
        let piece = if self.text.is_empty() { piece.trim_start() } else { piece };
        if piece.is_empty() {
            return;
        }
        let gap = if std::mem::take(&mut self.paused) { "\n\n" } else { "" };
        let piece = format!("{gap}{piece}");
        self.text.push_str(&piece);
        // Nobody listening any more is not an error: the whole text is returned too.
        let _ = self.sink.send(piece);
    }

    /// What follows is a new paragraph: the model speaks again after a search.
    pub fn pause(&mut self) {
        self.paused = !self.text.is_empty();
    }

    /// A page the answer relies on. The vendors require sources to be shown.
    pub fn cite(&mut self, title: &Value, url: &Value) {
        let Some(url) = url.as_str().and_then(|url| Url::parse(url).ok()) else { return };
        let known = self.sources.iter().any(|(_, source)| *source == url);
        if known || !matches!(url.scheme(), "http" | "https") {
            return;
        }
        let title = title.as_str().unwrap_or_default().replace(['[', ']', '\n', '\r'], " ");
        let title = if title.trim().is_empty() { url.host_str().unwrap_or_default() } else { title.trim() };
        self.sources.push((title.to_owned(), url));
    }

    pub fn finish(&mut self) {
        self.finished = true;
    }

    fn close(mut self) -> Result<String, AgentError> {
        if !self.finished {
            tracing::warn!("the answer was cut before its end");
            return Err(failed("agent_failed"));
        }
        if self.text.trim().is_empty() {
            return Err(failed("agent_empty"));
        }
        let mut list = String::new();
        for (title, url) in &self.sources {
            // Some models already put the link in the sentence.
            if !self.text.contains(url.as_str()) {
                list.push_str(&format!("\n- [{title}](<{url}>)"));
            }
        }
        if !list.is_empty() {
            self.say(&format!("\n{list}"));
        }
        Ok(self.text)
    }
}

/// Hands every event to `on` until the answer is finished, too long, silent for `idle`, or cut.
pub(super) async fn read(
    mut response: Response,
    idle: Duration,
    sink: TextSink,
    mut on: impl FnMut(&Value, &mut Answer) -> Result<(), AgentError>,
) -> Result<String, AgentError> {
    let mut answer = Answer::new(sink);
    let mut events = Events::default();
    let mut received = 0;
    let mut open = true;
    while open {
        let wait = if answer.finished { GRACE } else { idle };
        let ready = match timeout(wait, response.chunk()).await {
            Ok(Ok(Some(chunk))) => {
                received += chunk.len();
                events.push(&chunk)
            }
            Ok(Ok(None)) => {
                open = false;
                events.end()
            }
            _ if answer.finished => break,
            Ok(Err(e)) => {
                tracing::warn!(error = ?e.without_url(), "the connection was cut before the end of the answer");
                return Err(failed("agent_failed"));
            }
            Err(_) => return Err(AgentError::Failed(Note::new("agent_silent").with("seconds", idle.as_secs()))),
        };
        for data in ready {
            if data == "[DONE]" {
                answer.finish();
                open = false;
            } else if let Ok(event) = serde_json::from_str(&data) {
                on(&event, &mut answer)?;
            }
        }
        if received > MAX_STREAM || answer.text.len() > MAX_TEXT {
            return Err(failed("agent_too_long"));
        }
    }
    answer.close()
}

/// Splits a byte stream into the `data` of its events. Chunks may end anywhere, even inside a character.
/// Event names are ignored: every vendor repeats them in the data.
#[derive(Default)]
struct Events {
    line: Vec<u8>,
    data: Option<String>,
    /// The last byte was a `\r`: a `\n` now belongs to the same line ending.
    after_cr: bool,
}

impl Events {
    fn push(&mut self, chunk: &[u8]) -> Vec<String> {
        let mut ready = Vec::new();
        for &byte in chunk {
            let after_cr = std::mem::replace(&mut self.after_cr, byte == b'\r');
            match byte {
                b'\n' if after_cr => {}
                b'\n' | b'\r' => ready.extend(self.end_line()),
                _ => self.line.push(byte),
            }
        }
        ready
    }

    /// What is left when the connection closes: some servers forget the last blank line.
    fn end(&mut self) -> Vec<String> {
        let last = self.end_line();
        last.into_iter().chain(self.data.take()).collect()
    }

    fn end_line(&mut self) -> Option<String> {
        let line = std::mem::take(&mut self.line);
        if line.is_empty() {
            return self.data.take();
        }
        let line = String::from_utf8_lossy(&line);
        let value = line.trim_start_matches('\u{feff}').strip_prefix("data:")?;
        let value = value.strip_prefix(' ').unwrap_or(value);
        match &mut self.data {
            Some(data) => {
                data.push('\n');
                data.push_str(value);
            }
            None => self.data = Some(value.to_owned()),
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;
    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        net::TcpListener,
        sync::mpsc,
    };

    use super::*;

    #[test]
    fn events_survive_any_split() {
        let stream = "\u{feff}: hello\r\nevent: x\r\ndata: {\"a\":\"é\"}\r\n\r\n:ping\n\ndata:one\ndata: two\n\nid: 1\rdata: r\r\rdata: last";
        let expected = ["{\"a\":\"é\"}", "one\ntwo", "r", "last"];
        for size in 1..stream.len() {
            let mut events = Events::default();
            let mut got: Vec<String> = stream.as_bytes().chunks(size).flat_map(|chunk| events.push(chunk)).collect();
            got.extend(events.end());
            assert_eq!(got, expected, "chunks of {size}");
        }
    }

    #[test]
    fn pieces_add_up_to_the_answer_and_its_sources() {
        let (sink, mut pieces) = mpsc::unbounded_channel();
        let mut answer = Answer::new(sink);
        answer.pause();
        answer.say("\n Let me look.");
        answer.pause();
        answer.pause();
        answer.say("It is 4 (https://a.org/x).");
        answer.cite(&json!("Seen"), &json!("https://a.org/x"));
        answer.cite(&json!("A [b]"), &json!("https://b.org/"));
        answer.cite(&json!("Again"), &json!("https://b.org/"));
        answer.cite(&json!(null), &json!("https://c.org/1"));
        answer.cite(&json!("Bad"), &json!("javascript:alert(1)"));
        answer.finish();
        let text = answer.close().unwrap();
        assert_eq!(
            text,
            "Let me look.\n\nIt is 4 (https://a.org/x).\n\n- [A  b](<https://b.org/>)\n- [c.org](<https://c.org/1>)"
        );
        let mut heard = String::new();
        while let Ok(piece) = pieces.try_recv() {
            heard.push_str(&piece);
        }
        assert_eq!(heard, text);
    }

    /// Serves `body` as is, then keeps the connection open. Returns once the client has hung up.
    async fn serve(body: &'static str) -> (Response, tokio::task::JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let _ = socket.read(&mut [0; 4096]).await.unwrap();
            socket.write_all(b"HTTP/1.1 200 OK\r\n\r\n").await.unwrap();
            socket.write_all(body.as_bytes()).await.unwrap();
            while socket.read(&mut [0; 64]).await.is_ok_and(|n| n > 0) {}
        });
        (reqwest::get(url).await.unwrap(), server)
    }

    fn say(event: &Value, answer: &mut Answer) -> Result<(), AgentError> {
        answer.say(event["t"].as_str().unwrap_or_default());
        if event["end"] == true {
            answer.finish();
        }
        Ok(())
    }

    async fn code(body: &'static str, idle: Duration) -> Result<String, String> {
        let (response, server) = serve(body).await;
        let answer = read(response, idle, mpsc::unbounded_channel().0, say).await;
        timeout(Duration::from_secs(5), server).await.expect("the connection is closed").unwrap();
        answer.map_err(|e| e.to_string())
    }

    #[tokio::test]
    async fn silence_ends_the_call_but_not_a_finished_answer() {
        let idle = Duration::from_millis(100);
        assert_eq!(code("data: {\"t\":\"half\"}\n\n", idle).await, Err("agent_silent".into()));
        assert_eq!(code("data: {\"t\":\"whole\",\"end\":true}\n\n", idle).await, Ok("whole".into()));
        assert_eq!(code("data: {\"t\":\"whole\"}\n\ndata: [DONE]\n\n", idle).await, Ok("whole".into()));
        assert_eq!(code("data: [DONE]\n\n", idle).await, Err("agent_empty".into()));
    }

    #[tokio::test]
    async fn an_endless_answer_is_cut() {
        let line = format!("data: {{\"t\":\"{}\"}}\n\n", "a".repeat(MAX_TEXT + 1));
        assert_eq!(code(line.leak(), IDLE).await, Err("agent_too_long".into()));
    }
}
