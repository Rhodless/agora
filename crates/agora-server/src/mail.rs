//! Outgoing email: sign-in codes and invitations, in the language of their reader.

use std::time::Duration;

use agora_store::{Error, Result, StoredMail};
use agora_types::Locale;
use lettre::message::{Mailbox, MultiPart};
use lettre::transport::smtp::Error as SmtpError;
use lettre::transport::smtp::authentication::Credentials;
use lettre::transport::smtp::client::{Tls, TlsParameters};
use lettre::{Address, AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor};

use crate::app::App;

const TIMEOUT: Duration = Duration::from_secs(15);
/// TLS from the first byte. Every other port starts in clear and must switch to TLS before anything is said.
const TLS_PORT: u16 = 465;

pub enum Letter<'a> {
    Code { code: &'a str, minutes: i64 },
    Invitation { by: &'a str, url: &'a str },
    NewPassword { url: &'a str },
    Test,
}

/// Refuses settings that could never work, before they are saved.
pub fn check(host: &str, port: u16, from: &str) -> Result<()> {
    if host.is_empty() || host.contains(|c: char| c.is_whitespace() || c == '/') || port == 0 {
        return Err(Error::invalid("mail_server_invalid"));
    }
    from.parse::<Mailbox>().map(|_| ()).map_err(|_| Error::invalid("mail_from_invalid"))
}

/// `locale`: the reader's choice, the workspace's otherwise.
pub async fn send(app: &App, to: &str, locale: Option<Locale>, letter: Letter<'_>) -> Result<()> {
    let config = app.store.config().await?;
    let server = config.mail.ok_or_else(|| Error::conflict("mail_not_configured"))?;
    let written = write(locale.unwrap_or(config.settings.locale), &config.settings.workspace_name, &letter);
    let message = compose(&server.from, to, written)?;
    let password = match &server.password {
        Some(sealed) => Some(app.secrets.open(sealed).ok_or_else(|| Error::conflict("mail_password_unreadable"))?),
        None => None,
    };
    let transport = connect(&server, password)?;
    match tokio::time::timeout(TIMEOUT, transport.send(message)).await {
        Ok(Ok(_)) => Ok(()),
        Ok(Err(e)) => Err(explain(&e, &server)),
        Err(_) => Err(Error::invalid("mail_timeout").with("host", &server.host)),
    }
}

fn compose(from: &str, to: &str, written: Written) -> Result<Message> {
    let from: Mailbox = from.parse().map_err(|_| Error::invalid("mail_from_invalid"))?;
    let to: Address = to.parse().map_err(|_| Error::invalid("email_invalid"))?;
    Message::builder()
        .from(from)
        .to(to.into())
        .subject(written.subject)
        .multipart(MultiPart::alternative_plain_html(written.text, written.html))
        .map_err(|_| Error::invalid("mail_from_invalid"))
}

fn connect(server: &StoredMail, password: Option<String>) -> Result<AsyncSmtpTransport<Tokio1Executor>> {
    let host = server.host.as_str();
    // Nothing to protect from a relay on this machine, which rarely has a certificate.
    let tls = if matches!(host, "localhost" | "127.0.0.1" | "::1") {
        Tls::None
    } else {
        let parameters = TlsParameters::new(host.to_owned()).map_err(|e| explain(&e, server))?;
        if server.port == TLS_PORT { Tls::Wrapper(parameters) } else { Tls::Required(parameters) }
    };
    let mut builder = AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous(host).port(server.port).tls(tls);
    if let Some(password) = password {
        builder = builder.credentials(Credentials::new(server.username.clone(), password));
    }
    Ok(builder.timeout(Some(TIMEOUT)).build())
}

fn explain(e: &SmtpError, server: &StoredMail) -> Error {
    if let Some(status) = e.status() {
        let code = status.to_string();
        // 530, 534 and 535: the server wants a sign-in, or refuses this one.
        return if matches!(code.as_str(), "530" | "534" | "535") {
            Error::invalid("mail_login_refused").with("host", &server.host)
        } else {
            Error::invalid("mail_refused").with("host", &server.host).with("answer", e)
        };
    }
    if e.is_timeout() {
        return Error::invalid("mail_timeout").with("host", &server.host);
    }
    // `is_client` covers a server that does not offer what we require.
    let code =
        if e.is_tls() || e.is_client() { Error::invalid("mail_insecure") } else { Error::invalid("mail_unreachable") };
    code.with("host", &server.host).with("port", server.port)
}

struct Written {
    subject: String,
    text: String,
    html: String,
}

/// `{workspace}`, `{by}` and `{minutes}` are replaced.
struct Words {
    code_subject: &'static str,
    code: &'static str,
    invitation_subject: &'static str,
    invitation: &'static str,
    join: &'static str,
    password_subject: &'static str,
    password: &'static str,
    choose: &'static str,
    unexpected: &'static str,
    test_subject: &'static str,
    test: &'static str,
}

fn words(locale: Locale) -> &'static Words {
    match locale {
        Locale::En => &Words {
            code_subject: "Your sign-in code for {workspace}",
            code: "Enter this code to sign in to {workspace}. It works for {minutes} minutes.",
            invitation_subject: "{by} invited you to {workspace}",
            invitation: "{by} invited you to join {workspace}. Choose a password to get in. This link works once, for 7 days.",
            join: "Join {workspace}",
            password_subject: "Choose a new password for {workspace}",
            password: "Use this link to choose a new password for {workspace}. It works once, for 7 days.",
            choose: "Choose a password",
            unexpected: "If you were not expecting this email, you can ignore it.",
            test_subject: "Email works for {workspace}",
            test: "{workspace} can now send invitations and sign-in codes.",
        },
        Locale::Fr => &Words {
            code_subject: "Votre code de connexion à {workspace}",
            code: "Saisissez ce code pour vous connecter à {workspace}. Il est valable {minutes} minutes.",
            invitation_subject: "{by} vous invite dans {workspace}",
            invitation: "{by} vous invite à rejoindre {workspace}. Choisissez un mot de passe pour entrer. Ce lien fonctionne une seule fois, pendant 7 jours.",
            join: "Rejoindre {workspace}",
            password_subject: "Choisissez un nouveau mot de passe pour {workspace}",
            password: "Utilisez ce lien pour choisir un nouveau mot de passe pour {workspace}. Il fonctionne une seule fois, pendant 7 jours.",
            choose: "Choisir un mot de passe",
            unexpected: "Si vous n’attendiez pas cet e-mail, vous pouvez l’ignorer.",
            test_subject: "L’envoi d’e-mails fonctionne pour {workspace}",
            test: "{workspace} peut maintenant envoyer des invitations et des codes de connexion.",
        },
        Locale::Es => &Words {
            code_subject: "Tu código para entrar en {workspace}",
            code: "Escribe este código para entrar en {workspace}. Es válido durante {minutes} minutos.",
            invitation_subject: "{by} te invita a {workspace}",
            invitation: "{by} te invita a unirte a {workspace}. Elige una contraseña para entrar. Este enlace funciona una sola vez, durante 7 días.",
            join: "Unirme a {workspace}",
            password_subject: "Elige una nueva contraseña para {workspace}",
            password: "Usa este enlace para elegir una nueva contraseña para {workspace}. Funciona una sola vez, durante 7 días.",
            choose: "Elegir una contraseña",
            unexpected: "Si no esperabas este correo, puedes ignorarlo.",
            test_subject: "El correo funciona en {workspace}",
            test: "{workspace} ya puede enviar invitaciones y códigos de acceso.",
        },
        Locale::De => &Words {
            code_subject: "Ihr Anmeldecode für {workspace}",
            code: "Geben Sie diesen Code ein, um sich bei {workspace} anzumelden. Er gilt {minutes} Minuten.",
            invitation_subject: "{by} lädt Sie zu {workspace} ein",
            invitation: "{by} lädt Sie zu {workspace} ein. Wählen Sie ein Passwort, um loszulegen. Dieser Link funktioniert einmal und gilt 7 Tage.",
            join: "{workspace} beitreten",
            password_subject: "Wählen Sie ein neues Passwort für {workspace}",
            password: "Über diesen Link wählen Sie ein neues Passwort für {workspace}. Er funktioniert einmal und gilt 7 Tage.",
            choose: "Passwort wählen",
            unexpected: "Wenn Sie diese E-Mail nicht erwartet haben, können Sie sie ignorieren.",
            test_subject: "Der E-Mail-Versand für {workspace} funktioniert",
            test: "{workspace} kann jetzt Einladungen und Anmeldecodes verschicken.",
        },
        Locale::It => &Words {
            code_subject: "Il tuo codice di accesso a {workspace}",
            code: "Inserisci questo codice per accedere a {workspace}. È valido per {minutes} minuti.",
            invitation_subject: "{by} ti invita in {workspace}",
            invitation: "{by} ti invita a entrare in {workspace}. Scegli una password per iniziare. Questo link funziona una sola volta, per 7 giorni.",
            join: "Entra in {workspace}",
            password_subject: "Scegli una nuova password per {workspace}",
            password: "Usa questo link per scegliere una nuova password per {workspace}. Funziona una sola volta, per 7 giorni.",
            choose: "Scegli una password",
            unexpected: "Se non aspettavi questa email, puoi ignorarla.",
            test_subject: "L’invio delle email funziona per {workspace}",
            test: "{workspace} ora può inviare inviti e codici di accesso.",
        },
        Locale::Pt => &Words {
            code_subject: "Seu código de acesso a {workspace}",
            code: "Digite este código para entrar em {workspace}. Ele vale por {minutes} minutos.",
            invitation_subject: "{by} convidou você para {workspace}",
            invitation: "{by} convidou você para participar de {workspace}. Escolha uma senha para entrar. Este link funciona uma única vez, por 7 dias.",
            join: "Entrar em {workspace}",
            password_subject: "Escolha uma nova senha para {workspace}",
            password: "Use este link para escolher uma nova senha para {workspace}. Ele funciona uma única vez, por 7 dias.",
            choose: "Escolher uma senha",
            unexpected: "Se você não esperava este e-mail, pode ignorá-lo.",
            test_subject: "O envio de e-mails funciona em {workspace}",
            test: "{workspace} já pode enviar convites e códigos de acesso.",
        },
        Locale::Ja => &Words {
            code_subject: "{workspace} のログインコード",
            code: "{workspace} にログインするには、このコードを入力してください。有効時間は {minutes} 分です。",
            invitation_subject: "{by} さんから {workspace} への招待",
            invitation: "{by} さんがあなたを {workspace} に招待しました。パスワードを設定して参加してください。このリンクは 7 日間有効で、1 回だけ使えます。",
            join: "{workspace} に参加",
            password_subject: "{workspace} の新しいパスワードを設定してください",
            password: "このリンクから {workspace} の新しいパスワードを設定できます。リンクは 7 日間有効で、1 回だけ使えます。",
            choose: "パスワードを設定",
            unexpected: "このメールに心当たりがない場合は、無視してください。",
            test_subject: "{workspace} のメール送信テスト",
            test: "{workspace} から招待とログインコードを送信できるようになりました。",
        },
        Locale::Zh => &Words {
            code_subject: "您的 {workspace} 登录验证码",
            code: "请输入此验证码登录 {workspace}，{minutes} 分钟内有效。",
            invitation_subject: "{by} 邀请您加入 {workspace}",
            invitation: "{by} 邀请您加入 {workspace}。设置密码即可进入。此链接 7 天内有效，只能使用一次。",
            join: "加入 {workspace}",
            password_subject: "为 {workspace} 设置新密码",
            password: "请通过此链接为 {workspace} 设置新密码。链接 7 天内有效，只能使用一次。",
            choose: "设置密码",
            unexpected: "如果您并未期待这封邮件，请忽略它。",
            test_subject: "{workspace} 的邮件发送正常",
            test: "{workspace} 现在可以发送邀请和登录验证码了。",
        },
    }
}

fn write(locale: Locale, workspace: &str, letter: &Letter<'_>) -> Written {
    let words = words(locale);
    let (by, minutes) = match letter {
        Letter::Invitation { by, .. } => (*by, String::new()),
        Letter::Code { minutes, .. } => ("", minutes.to_string()),
        _ => ("", String::new()),
    };
    let fill = |text: &str| text.replace("{minutes}", &minutes).replace("{by}", by).replace("{workspace}", workspace);
    // What the reader came for: a code to copy, or a button and its address.
    let (subject, body, code, button) = match letter {
        Letter::Code { code, .. } => (words.code_subject, words.code, Some(*code), None),
        Letter::Invitation { url, .. } => {
            (words.invitation_subject, words.invitation, None, Some((fill(words.join), *url)))
        }
        Letter::NewPassword { url } => (words.password_subject, words.password, None, Some((fill(words.choose), *url))),
        Letter::Test => (words.test_subject, words.test, None, None),
    };
    let (subject, body) = (fill(subject), fill(body));
    let note = if matches!(letter, Letter::Test) { "" } else { words.unexpected };

    let action = code.or(button.as_ref().map(|(_, url)| *url)).unwrap_or_default();
    let text = [body.as_str(), action, note].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join("\n\n");
    let action = match (code, &button) {
        (Some(code), _) => {
            format!(r#"<p style="margin:24px 0;font-size:32px;font-weight:600;letter-spacing:6px">{code}</p>"#)
        }
        (None, Some((label, url))) => format!(
            r#"<p style="margin:24px 0"><a href="{url}" style="display:inline-block;padding:10px 18px;border-radius:6px;background:#1f1f1e;color:#ffffff;text-decoration:none;font-weight:600">{label}</a></p>
<p style="margin:0 0 24px;font-size:13px;color:#6b6b68;word-break:break-all">{url}</p>"#,
            url = escape(url),
            label = escape(label),
        ),
        (None, None) => String::new(),
    };
    let html = format!(
        r#"<!doctype html>
<html lang="{locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>{subject}</title></head>
<body style="margin:0;padding:32px 20px;background:#ffffff;color:#1f1f1e;font:16px/1.5 -apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
<div style="max-width:480px;margin:0 auto">
<p style="margin:0">{body}</p>
{action}
<p style="margin:24px 0 0;font-size:13px;color:#6b6b68">{note}</p>
</div></body></html>"#,
        subject = escape(&subject),
        body = escape(&body),
    );
    Written { subject, text, html }
}

/// Names are chosen by people: they must stay text.
fn escape(text: &str) -> String {
    text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

#[cfg(test)]
mod tests {
    use super::*;

    const URL: &str = "https://agora.example/invite/abc";

    #[test]
    fn every_language_says_everything() {
        for &locale in Locale::ALL {
            let letters = [
                Letter::Code { code: "123456", minutes: 10 },
                Letter::Invitation { by: "Ada", url: URL },
                Letter::NewPassword { url: URL },
                Letter::Test,
            ];
            for letter in letters {
                let Written { subject, text, html } = write(locale, "Acme", &letter);
                for part in [&subject, &text, &html] {
                    assert!(part.contains("Acme"), "{locale}: {part}");
                }
                assert!(!format!("{subject}{text}").contains(['{', '}']), "{locale}: {subject} {text}");
                let expected: &[&str] = match letter {
                    Letter::Code { .. } => &["123456", "10"],
                    Letter::Invitation { .. } => &["Ada", URL],
                    Letter::NewPassword { .. } => &[URL],
                    Letter::Test => &[],
                };
                for value in expected {
                    assert!(text.contains(value) && html.contains(value), "{locale}: {value} is missing");
                }
            }
        }
    }

    #[test]
    fn a_name_cannot_write_html_nor_headers() {
        let letter = Letter::Invitation { by: "<b>Ada</b>\r\nBcc: eve@evil.example", url: URL };
        let written = write(Locale::En, "R&D \"lab\"", &letter);
        assert!(written.html.contains("&lt;b&gt;Ada") && written.html.contains("R&amp;D &quot;lab&quot;"));
        let message = compose("Agora <agora@acme.com>", "bob@acme.com", written).unwrap().formatted();
        let message = String::from_utf8(message).unwrap();
        let headers = message.split("\r\n\r\n").next().unwrap();
        assert!(!headers.lines().any(|line| line.to_lowercase().starts_with("bcc")), "{headers}");
    }

    #[test]
    fn settings_that_cannot_work_are_refused() {
        assert!(check("smtp.acme.com", 587, "Agora <agora@acme.com>").is_ok());
        assert!(check("smtp.acme.com", 587, "agora@acme.com").is_ok());
        for (host, port, from) in [
            ("", 587, "agora@acme.com"),
            ("https://smtp.acme.com", 587, "agora@acme.com"),
            ("smtp.acme.com", 0, "agora@acme.com"),
            ("smtp.acme.com", 587, "agora"),
        ] {
            assert!(check(host, port, from).is_err(), "{host} {port} {from}");
        }
    }
}
