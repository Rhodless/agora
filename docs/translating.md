# Translating Agora

The interface is written in English first. The other languages are checked against it.

## Where the words are

| Words | File |
| --- | --- |
| The interface | `web/messages/<locale>/*.json`, one file per area |
| Everything the server says to people | `web/messages/<locale>/errors.json`, by code |
| Emails: codes, invitations, new passwords | the `words` function of `crates/agora-server/src/mail.rs` |

The server never sends a sentence to the web app. It sends a code and its values, `{ "code": "agent_timeout", "params":
{ "seconds": "300" } }`, and each reader sees it in their own language.

Agents answer in the language of the request. Their instructions stay in English and need no translation.

## Improve a language

Edit the file, then check it:

```sh
cd web
bun install
bun run i18n
```

The check compares every language with the English files. A key that is missing falls back to English in the app.

Messages follow the [ICU format](https://unicode-org.github.io/icu/userguide/format_parse/messages/). Keep what is
between braces as it is, and keep tags such as `<b>`:

```json
"codeSent": "We sent a code to <b>{email}</b>."
```

Plurals differ from one language to the next. Use the forms of yours, not those of English. French also needs a no-break
space inside its quotes and before `:`, `;`, `?` and `!`: the check says where one is missing.

## Add a language

Agora knows English, French, Spanish, German, Italian, Portuguese, Japanese and Chinese: `en`, `fr`, `es`, `de`, `it`,
`pt`, `ja`, `zh`. For another one:

1. Add it to `Locale` in `crates/agora-types/src/lib.rs`, then run `just types`.
2. Follow the compiler: `mail.rs` needs its emails, `prompts.rs` the name of the language for the agents.
3. Follow TypeScript: `web/src/lib/types.ts` holds the name shown in the list of languages.
4. Copy `web/messages/en` to `web/messages/<locale>` and translate the values.
5. Run `just lint` and `just test`.

## How it should sound

- Short sentences and everyday words. A button says what it does, and the message that follows uses the same verb.
- The polite form where the language has one.
- An error says what happened, then what to do.
- No marketing, no exclamation marks, no em dashes.
- Translate the meaning. If the English is unclear, fix the English first.

In doubt, read the interface aloud. If you would not say it to a colleague, change it.
