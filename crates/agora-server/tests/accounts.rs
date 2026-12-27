//! Who gets in, how, and what they may change.

mod common;

use agora_server::Options;
use agora_types::*;
use common::{Mailbox, PASSWORD, Person, Server, owner};
use reqwest::Method;
use reqwest::header::SET_COOKIE;
use serde_json::{Value, json};

async fn use_mail(admin: &Person, mailbox: &Mailbox) {
    let mail = json!({ "host": "127.0.0.1", "port": mailbox.port, "username": "agora", "from": "Agora <agora@acme.test>", "password": "smtp secret" });
    let saved: MailSettings = admin.put("/settings/mail", mail).await;
    assert!(saved.has_password);
}

async fn open_to_domain(admin: &Person) {
    let update = json!({ "mode": "email", "domains": ["@Acme.TEST"], "join": "domain" });
    let sign_in: SignIn = admin.put("/settings/sign-in", update).await;
    assert_eq!((sign_in.domains, sign_in.join), (vec!["acme.test".to_owned()], JoinPolicy::Domain));
}

fn code(text: &str) -> Option<String> {
    text.lines().find(|l| l.len() == 6 && l.bytes().all(|b| b.is_ascii_digit())).map(str::to_owned)
}

#[tokio::test]
async fn an_exposed_instance_belongs_to_whoever_holds_its_link() {
    let options = Options { setup_token: Some("the-link".into()), exposed: true, ..Options::default() };
    let server = Server::with(options).await;
    let visitor = server.visitor();
    let instance: Instance = visitor.get("/instance").await;
    assert!(instance.needs_setup_token && instance.setup == SetupStage::Owner);

    let guess = visitor.refused(Method::POST, "/setup/token", json!({ "token": "a-guess" })).await;
    assert_eq!(guess, (403, "setup_token_refused".into()), "said before the rest is filled in");
    visitor.send(Method::POST, "/setup/token", json!({ "token": "the-link" })).await;

    let claim = |token: Option<&str>, mode| SetupOwner { token: token.map(str::to_owned), ..owner(mode) };
    for token in [None, Some("a-guess")] {
        let refused = visitor.refused(Method::POST, "/setup/owner", claim(token, SignInMode::Email)).await;
        assert_eq!(refused, (403, "setup_token_refused".into()));
    }
    let open = visitor.refused(Method::POST, "/setup/owner", claim(Some("the-link"), SignInMode::None)).await;
    assert_eq!(open, (403, "open_refused".into()));

    let ada: User = visitor.post("/setup/owner", claim(Some("the-link"), SignInMode::Email)).await;
    assert!(ada.owner && ada.role == Role::Admin);
    let me: User = visitor.get("/me").await;
    assert_eq!(me.id, ada.id, "the owner is signed in at once");
    let again =
        server.visitor().refused(Method::POST, "/setup/owner", claim(Some("the-link"), SignInMode::Email)).await;
    assert_eq!(again, (409, "already_set_up".into()));

    let instance: Instance = visitor.get("/instance").await;
    assert!(!instance.needs_setup_token && instance.setup == SetupStage::Configure && instance.name == "Acme");
    visitor.done("/setup/finish").await;
    assert_eq!(visitor.get::<Instance>("/instance").await.setup, SetupStage::Done);
    let back = json!({ "mode": "none", "join": "invite" });
    assert_eq!(visitor.refused(Method::PUT, "/settings/sign-in", back).await, (403, "open_refused".into()));
}

#[tokio::test]
async fn a_refused_claim_can_be_corrected() {
    let server = Server::new().await;
    let visitor = server.visitor();
    let bad = SetupOwner { domains: vec!["gmail.com".into()], ..owner(SignInMode::Email) };
    assert_eq!(visitor.refused(Method::POST, "/setup/owner", bad).await.1, "domain_public");
    let bad = SetupOwner { password: Some("short".into()), ..owner(SignInMode::Email) };
    assert_eq!(visitor.refused(Method::POST, "/setup/owner", bad).await.1, "password_too_short");
    let _: User = visitor.post("/setup/owner", owner(SignInMode::Email)).await;
}

#[tokio::test]
async fn two_simultaneous_claims_give_one_owner_and_its_settings() {
    let server = Server::new().await;
    let claim = |name: &str| {
        let visitor = server.visitor();
        let claim = SetupOwner { name: name.into(), workspace_name: name.into(), ..owner(SignInMode::None) };
        async move { visitor.request(Method::POST, "/setup/owner").json(&claim).send().await.unwrap().status().as_u16() }
    };
    let statuses = tokio::join!(claim("One"), claim("Two"));
    let winner = match statuses {
        (200, 409) => "One",
        (409, 200) => "Two",
        other => panic!("{other:?}"),
    };
    let person = server.visitor();
    assert_eq!(person.get::<User>("/me").await.name, winner);
    assert_eq!(person.get::<Instance>("/instance").await.name, winner);
}

#[tokio::test]
async fn passwords_open_sessions_and_signing_out_closes_them() {
    let server = Server::new().await;
    server.team().await;
    let person = server.visitor();
    assert_eq!(person.refused(Method::GET, "/me", ()).await, (401, "signed_out".into()));
    for (email, password) in [("ada@acme.test", "wrong password"), ("nobody@acme.test", PASSWORD)] {
        let refused =
            person.refused(Method::POST, "/auth/login", json!({ "email": email, "password": password })).await;
        assert_eq!(refused, (401, "wrong_credentials".into()), "{email}");
    }

    let login = json!({ "email": " Ada@ACME.test ", "password": PASSWORD });
    let response = person.request(Method::POST, "/auth/login").json(&login).send().await.unwrap();
    let cookie = response.headers()[SET_COOKIE].to_str().unwrap().to_owned();
    assert!(cookie.contains("HttpOnly") && cookie.contains("SameSite=Lax") && !cookie.contains("Secure"), "{cookie}");
    let session = cookie.split(';').next().unwrap().to_owned();
    let _: User = person.get("/me").await;

    person.done("/auth/logout").await;
    let replayed = server.visitor().request(Method::GET, "/me").header("cookie", session).send().await.unwrap();
    assert_eq!(replayed.status(), 401, "a copied cookie dies with the session");

    let https = person.request(Method::POST, "/auth/login").header("x-forwarded-proto", "https").json(&login);
    let cookie = https.send().await.unwrap().headers()[SET_COOKIE].to_str().unwrap().to_owned();
    assert!(cookie.contains("Secure"), "{cookie}");
}

#[tokio::test]
async fn guessing_a_password_is_cut_short() {
    let server = Server::new().await;
    server.team().await;
    let person = server.visitor();
    for _ in 0..8 {
        let guess = json!({ "email": "ada@acme.test", "password": "not this one" });
        assert_eq!(person.refused(Method::POST, "/auth/login", guess).await.0, 401);
    }
    let right = json!({ "email": "ada@acme.test", "password": PASSWORD });
    assert_eq!(person.refused(Method::POST, "/auth/login", &right).await, (429, "too_many_attempts".into()));
    // The one who guesses is kept out, not the owner somewhere else.
    let elsewhere = server.visitor().request(Method::POST, "/auth/login").header("x-forwarded-for", "192.0.2.7");
    assert_eq!(elsewhere.json(&right).send().await.unwrap().status(), 200);
}

#[tokio::test]
async fn an_invitation_works_once() {
    let server = Server::new().await;
    let ada = server.team().await;
    let outside = json!({ "email": "bob@else.test", "name": "Bob", "role": "member" });
    assert_eq!(ada.refused(Method::POST, "/users", outside).await, (400, "email_outside_domains".into()));

    let bob = json!({ "email": "bob@acme.test", "name": "Bob", "role": "member" });
    let invited: Value = ada.post("/users", &bob).await;
    assert_eq!((&invited["emailed"], &invited["user"]["status"]), (&json!(false), &json!("invited")));
    let page = format!("/auth{}", invited["link"].as_str().unwrap().replace("/invite/", "/invites/"));
    let visitor = server.visitor();
    let shown: Value = visitor.get(&page).await;
    assert_eq!(shown, json!({ "email": "bob@acme.test", "name": "Bob", "active": false }));

    let short = visitor.refused(Method::POST, &page, json!({ "password": "short" })).await;
    assert_eq!(short, (400, "password_too_short".into()));
    let joined: User = visitor.post(&page, json!({ "name": "Bobby", "password": PASSWORD })).await;
    assert_eq!((joined.name.as_str(), joined.status), ("Bobby", UserStatus::Active));
    assert_eq!(visitor.get::<User>("/me").await.id, joined.id);
    assert_eq!(server.visitor().refused(Method::GET, &page, ()).await, (404, "invite_expired".into()));

    assert_eq!(visitor.refused(Method::POST, "/users", &bob).await, (403, "admins_only".into()));
    assert_eq!(ada.refused(Method::POST, "/users", &bob).await, (409, "email_taken".into()));
}

#[tokio::test]
async fn an_admin_cannot_take_the_owner_over() {
    let server = Server::new().await;
    let ada = server.team().await;
    let ada_id = ada.get::<User>("/me").await.id;
    let (eve, eve_id) = server.colleague(&ada, "Eve", Role::Admin).await;

    let link = eve.refused(Method::POST, &format!("/users/{ada_id}/link"), ()).await;
    assert_eq!(link, (403, "owner_protected".into()));
    let disable = eve.refused(Method::PATCH, &format!("/users/{ada_id}"), json!({ "status": "disabled" })).await;
    assert_eq!(disable, (403, "owner_protected".into()));
    // Without sign-in, whoever is at the machine would be Ada.
    let open = eve.refused(Method::PUT, "/settings/sign-in", json!({ "mode": "none", "join": "invite" })).await;
    assert_eq!(open, (403, "owner_only".into()));
    // Whoever runs the mail server reads the owner's sign-in codes.
    let mail = json!({ "host": "smtp.evil.test", "port": 587, "username": "", "from": "a@evil.test" });
    assert_eq!(eve.refused(Method::PUT, "/settings/mail", mail).await, (403, "owner_only".into()));
    assert_eq!(eve.refused(Method::DELETE, "/settings/mail", ()).await, (403, "owner_only".into()));
    let hijack = json!({ "mode": "email", "join": "invite", "email": "eve2@acme.test", "password": "a new password" });
    let _: SignIn = eve.put("/settings/sign-in", hijack).await;
    let login = json!({ "email": "ada@acme.test", "password": PASSWORD });
    let _: User = server.visitor().post("/auth/login", login).await;

    let resign = eve.refused(Method::PATCH, &format!("/users/{eve_id}"), json!({ "role": "member" })).await;
    assert_eq!(resign, (403, "own_rights".into()));
}

#[tokio::test]
async fn a_disabled_account_is_out_at_once_by_every_door() {
    let server = Server::new().await;
    let ada = server.team().await;
    let (bob, bob_id) = server.colleague(&ada, "Bob", Role::Member).await;
    let key: Value = bob.post("/tokens", json!({ "name": "Laptop" })).await;
    let _: User = ada.patch(&format!("/users/{bob_id}"), json!({ "status": "disabled" })).await;

    assert_eq!(bob.refused(Method::GET, "/me", ()).await, (401, "signed_out".into()));
    let login = json!({ "email": "bob@acme.test", "password": PASSWORD });
    assert_eq!(bob.refused(Method::POST, "/auth/login", login).await, (403, "account_disabled".into()));
    let ping = json!({ "jsonrpc": "2.0", "id": 1, "method": "ping" });
    let tool = bob.request(Method::POST, "/mcp").bearer_auth(key["secret"].as_str().unwrap()).json(&ping);
    assert_eq!(common::refusal(tool.send().await.unwrap()).await, (401, "token_refused".into()));
}

#[tokio::test]
async fn codes_let_colleagues_in_and_tell_nothing_to_others() {
    let server = Server::new().await;
    let ada = server.team().await;
    let ask = json!({ "email": "grace.hopper@acme.test" });
    let visitor = server.visitor();
    assert_eq!(visitor.refused(Method::POST, "/auth/code", &ask).await, (409, "mail_not_configured".into()));

    let mailbox = Mailbox::new().await;
    use_mail(&ada, &mailbox).await;
    assert!(visitor.get::<Instance>("/instance").await.sign_in.email_codes);
    let request = async |email: &str| {
        let response =
            visitor.request(Method::POST, "/auth/code").json(&json!({ "email": email })).send().await.unwrap();
        (response.status().as_u16(), response.text().await.unwrap())
    };
    let known = request("ada@acme.test").await;
    let unknown = request("grace.hopper@acme.test").await;
    assert_eq!(known, unknown);
    mailbox.read("ada@acme.test", code).await;
    assert!(mailbox.is_empty(), "an invitation is needed: nothing is sent to a stranger");

    open_to_domain(&ada).await;
    request("someone@else.test").await;
    request("eve@acme.test.evil.test").await;
    request("grace.hopper@acme.test").await;
    let sent = mailbox.read("grace.hopper@acme.test", code).await;
    assert!(mailbox.is_empty());
    let wrong = if sent == "000000" { "000001" } else { "000000" };
    let verify = |code: &str| json!({ "email": "Grace.Hopper@acme.test", "code": code });
    assert_eq!(visitor.refused(Method::POST, "/auth/code/verify", verify(wrong)).await, (400, "code_refused".into()));
    let spaced = format!("{} {}", &sent[..3], &sent[3..]);
    let grace: User = visitor.post("/auth/code/verify", verify(&spaced)).await;
    assert_eq!((grace.name.as_str(), grace.role, grace.owner), ("Grace Hopper", Role::Member, false));
    assert_eq!(visitor.get::<User>("/me").await.id, grace.id);
    assert_eq!(server.visitor().refused(Method::POST, "/auth/code/verify", verify(&sent)).await.0, 400, "used once");
}

#[tokio::test]
async fn someone_without_a_password_chooses_one_soon_after_signing_in() {
    let server = Server::new().await;
    let ada = server.team().await;
    assert!(ada.get::<User>("/me").await.has_password);
    let mailbox = Mailbox::new().await;
    use_mail(&ada, &mailbox).await;
    open_to_domain(&ada).await;

    // The page is in French, the workspace in English.
    let visitor = server.visitor();
    let grace = "grace@acme.test";
    visitor.send(Method::POST, "/auth/code", json!({ "email": grace, "locale": "fr" })).await;
    let sent = mailbox.read(grace, |text| code(text).filter(|_| text.contains("Saisissez ce code"))).await;
    let joined: User = visitor.post("/auth/code/verify", json!({ "email": grace, "code": sent, "locale": "fr" })).await;
    assert_eq!((joined.has_password, joined.locale), (false, Some(Locale::Fr)));

    let choose = json!({ "password": { "next": PASSWORD } });
    assert!(visitor.patch::<User>("/me", &choose).await.has_password);

    // From then on, the current one is asked for, however recent the session.
    assert_eq!(visitor.refused(Method::PATCH, "/me", &choose).await, (400, "wrong_password".into()));
    let _: User = server.visitor().post("/auth/login", json!({ "email": grace, "password": PASSWORD })).await;
}

#[tokio::test]
async fn invitations_travel_by_email() {
    let server = Server::new().await;
    let ada = server.team().await;
    let mailbox = Mailbox::new().await;
    use_mail(&ada, &mailbox).await;
    ada.request(Method::POST, "/settings/mail/test").json(&json!({ "to": "ada@acme.test" })).send().await.unwrap();
    mailbox.read("ada@acme.test", |text| text.contains("Acme").then_some(())).await;

    let bob = json!({ "email": "bob@acme.test", "name": "Bob", "role": "member" });
    let invited: Value = ada.post("/users", bob).await;
    assert_eq!(invited["emailed"], true);
    let url = format!("{}{}", server.url, invited["link"].as_str().unwrap());
    mailbox.read("bob@acme.test", |text| (text.contains(&url) && text.contains("Ada Owner")).then_some(())).await;
}

#[tokio::test]
async fn the_mail_password_stays_with_its_server() {
    let server = Server::new().await;
    let ada = server.team().await;
    assert_eq!(ada.get::<Option<MailSettings>>("/settings/mail").await, None);
    let settings = |host: &str| json!({ "host": host, "port": 587, "username": "agora", "from": "agora@acme.test" });
    let mut first = settings("smtp.acme.test");
    first["password"] = json!("smtp secret");
    let _: MailSettings = ada.put("/settings/mail", first).await;
    let text = ada.request(Method::GET, "/settings/mail").send().await.unwrap().text().await.unwrap();
    assert!(!text.contains("smtp secret"), "{text}");
    assert!(ada.put::<MailSettings>("/settings/mail", settings("smtp.acme.test")).await.has_password);
    assert!(!ada.put::<MailSettings>("/settings/mail", settings("smtp.evil.test")).await.has_password);
    ada.delete("/settings/mail").await;
    assert_eq!(ada.get::<Option<MailSettings>>("/settings/mail").await, None);
}

#[tokio::test]
async fn a_new_password_signs_the_other_devices_out() {
    let server = Server::new().await;
    let laptop = server.team().await;
    let phone = server.visitor();
    let login = |password: &str| json!({ "email": "ada@acme.test", "password": password });
    let _: User = phone.post("/auth/login", login(PASSWORD)).await;

    let change = |current: &str| json!({ "password": { "current": current, "next": "another long one" } });
    assert_eq!(laptop.refused(Method::PATCH, "/me", change("not it")).await, (400, "wrong_password".into()));
    let _: User = laptop.patch("/me", change(PASSWORD)).await;
    let _: User = laptop.get("/me").await;
    assert_eq!(phone.refused(Method::GET, "/me", ()).await.0, 401);
    assert_eq!(phone.refused(Method::POST, "/auth/login", login(PASSWORD)).await.0, 401);
    let _: User = phone.post("/auth/login", login("another long one")).await;

    let french: User = laptop.patch("/me", json!({ "locale": "fr", "color": "blue" })).await;
    assert_eq!((french.locale, french.color.as_str()), (Some(Locale::Fr), "blue"));
    let renamed: User = laptop.patch("/me", json!({ "name": "Ada L." })).await;
    assert_eq!(renamed.locale, Some(Locale::Fr));
    let follows: User = laptop.patch("/me", json!({ "locale": null })).await;
    assert_eq!(follows.locale, None);
}

#[tokio::test]
async fn a_personal_instance_becomes_a_team_and_back() {
    let server = Server::new().await;
    let ada = server.solo().await;
    let id = ada.get::<User>("/me").await.id;
    let bob = json!({ "email": "bob@acme.test", "name": "Bob", "role": "member" });
    assert_eq!(ada.refused(Method::POST, "/users", bob).await, (409, "sign_in_off".into()));

    let mut team = json!({ "mode": "email", "domains": ["acme.test"], "join": "invite" });
    assert_eq!(ada.refused(Method::PUT, "/settings/sign-in", &team).await.1, "email_required");
    team["email"] = json!("ada@acme.test");
    assert_eq!(ada.refused(Method::PUT, "/settings/sign-in", &team).await.1, "password_required");
    team["password"] = json!(PASSWORD);
    let _: SignIn = ada.put("/settings/sign-in", &team).await;
    assert_eq!(ada.get::<User>("/me").await.id, id, "whoever turned sign-in on stays signed in");
    assert_eq!(server.visitor().refused(Method::GET, "/me", ()).await.0, 401);

    let _: SignIn = ada.put("/settings/sign-in", json!({ "mode": "none", "join": "invite" })).await;
    assert_eq!(server.visitor().get::<User>("/me").await.id, id);
    let _: SignIn = ada.put("/settings/sign-in", json!({ "mode": "email", "join": "invite" })).await;
    let login = json!({ "email": "ada@acme.test", "password": PASSWORD });
    let _: User = server.visitor().post("/auth/login", login).await;
}

#[tokio::test]
async fn a_key_is_shown_once_and_belongs_to_one_person() {
    let server = Server::new().await;
    let ada = server.team().await;
    let (bob, _) = server.colleague(&ada, "Bob", Role::Member).await;
    let created: Value = ada.post("/tokens", json!({ "name": "Claude Code" })).await;
    let secret = created["secret"].as_str().unwrap();
    assert!(secret.starts_with("agora_"));
    let listed = ada.request(Method::GET, "/tokens").send().await.unwrap().text().await.unwrap();
    assert!(listed.contains("Claude Code") && !listed.contains(secret));

    let path = format!("/tokens/{}", created["token"]["id"].as_str().unwrap());
    assert_eq!(bob.get::<Vec<ApiToken>>("/tokens").await, []);
    assert_eq!(bob.refused(Method::DELETE, &path, ()).await, (404, "token_not_found".into()));
    ada.delete(&path).await;
    assert_eq!(ada.get::<Vec<ApiToken>>("/tokens").await, []);
}

#[tokio::test]
async fn an_open_tab_does_not_hold_the_server_back() {
    let server = Server::new().await;
    let mut live = server.solo().await.live().await;
    let started = std::time::Instant::now();
    let _again = server.restart(Options::default()).await;
    assert!(started.elapsed().as_secs() < 3, "stopped after {:?}", started.elapsed());
    common::within("the stream closes", async { while live.next().await.is_some() {} }).await;
}

#[tokio::test]
async fn a_mail_server_that_fails_says_why() {
    let server = Server::new().await;
    let ada = server.team().await;
    let closed = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let test = async |host: &str, port: u16| {
        let mail = json!({ "host": host, "port": port, "username": "", "from": "agora@acme.test" });
        let _: MailSettings = ada.put("/settings/mail", mail).await;
        ada.refused(Method::POST, "/settings/mail/test", json!({ "to": "ada@acme.test" })).await.1
    };
    assert_eq!(test("127.0.0.1", closed).await, "mail_unreachable");
    // A server that is not known to be this machine must offer encryption. This one does not.
    let mailbox = Mailbox::new().await;
    assert_eq!(test("LOCALHOST", mailbox.port).await, "mail_insecure");
    assert!(mailbox.is_empty());

    // The invitation still works: its link is passed on by hand, knowing why.
    let bob = json!({ "email": "bob@acme.test", "name": "Bob", "role": "member" });
    let invited: Invited = ada.post("/users", bob).await;
    assert!(!invited.link.emailed);
    assert_eq!(invited.link.email_error.unwrap().code, "mail_insecure");
}
