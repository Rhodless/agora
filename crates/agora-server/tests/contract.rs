//! The promises between the server and the web app that no compiler checks.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use agora_types::Locale;

fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).ancestors().nth(2).unwrap().to_owned()
}

/// Every source file under `dir` with one of these extensions, without the unit tests.
fn sources(dir: &Path, extensions: &[&str], found: &mut Vec<(PathBuf, String)>) {
    for entry in fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        let name = path.file_name().unwrap().to_string_lossy().into_owned();
        if path.is_dir() {
            if !["tests", "node_modules", "target"].contains(&name.as_str()) {
                sources(&path, extensions, found);
            }
        } else if name != "tests.rs" && path.extension().is_some_and(|e| extensions.iter().any(|x| e == *x)) {
            let text = fs::read_to_string(&path).unwrap();
            let code = text.split("#[cfg(test)]\nmod tests {").next().unwrap().to_owned();
            found.push((path, code));
        }
    }
}

fn rust() -> Vec<(PathBuf, String)> {
    let mut found = Vec::new();
    sources(&root().join("crates"), &["rs"], &mut found);
    found
}

fn catalog(locale: Locale) -> BTreeMap<String, String> {
    let file = root().join(format!("web/messages/{locale}/errors.json"));
    serde_json::from_str(&fs::read_to_string(file).unwrap()).unwrap()
}

/// The names of the values a sentence shows.
fn values(sentence: &str) -> BTreeSet<&str> {
    sentence.split('{').skip(1).filter_map(|s| s.split('}').next()).collect()
}

fn is_code(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
}

/// The first string in each call of `constructor`, or the arguments when they hold none.
fn codes_given_to<'a>(constructor: &str, code: &'a str) -> Vec<Result<&'a str, &'a str>> {
    // `fn failed(`, `Step::failed(` and `io::Error::new(` are something else.
    let other = |before: &str| {
        before.ends_with("fn ") || before.ends_with(|c: char| c.is_ascii_alphanumeric() || c == '_' || c == ':')
    };
    let calls = code.match_indices(constructor).filter(|(at, _)| !other(&code[..*at]));
    calls
        .map(|(at, _)| {
            let call = &code[at + constructor.len()..];
            let mut open = 1;
            let end = call.find(|c| {
                open += i32::from(c == '(') - i32::from(c == ')');
                c == '"' || open == 0
            });
            let (arguments, rest) = call.split_at(end.unwrap());
            rest.strip_prefix('"').and_then(|text| text.split('"').next()).ok_or(arguments)
        })
        .collect()
}

#[test]
fn every_error_code_has_its_sentence() {
    // A text search: a variable passes only under the name `code`, which the functions that forward one use.
    const CONSTRUCTORS: [&str; 8] = [
        "Note::new(",
        "Error::new(",
        "Error::invalid(",
        "Error::forbidden(",
        "Error::not_found(",
        "Error::conflict(",
        "failed(",
        "limited(",
    ];
    let catalog = catalog(Locale::En);
    let mut missing = BTreeSet::new();
    let mut seen = 0;
    for (path, code) in rust() {
        for constructor in CONSTRUCTORS {
            for found in codes_given_to(constructor, &code) {
                seen += 1;
                match found {
                    Ok(found) if catalog.contains_key(found) => {}
                    // In the engine, `failed` takes a note, whose own call is read too.
                    Err(arguments) if arguments.ends_with("code") || constructor == "failed(" => {}
                    Ok(found) | Err(found) => {
                        missing.insert(format!("{constructor}{found} in {}", path.display()));
                    }
                }
            }
        }
    }
    assert!(seen > 70, "the scan found only {seen} codes: did the constructors change name?");
    assert!(missing.is_empty(), "write the code in the call, and add it to web/messages/en/errors.json: {missing:#?}");
}

#[test]
fn every_sentence_is_used_and_gets_its_values() {
    let mut files = rust();
    sources(&root().join("web/src"), &["ts", "tsx"], &mut files);
    let quoted =
        |s: &str| files.iter().any(|(_, code)| code.contains(&format!("\"{s}\"")) || code.contains(&format!("'{s}'")));
    let mut wrong = Vec::new();
    let french = catalog(Locale::Fr);
    let english = catalog(Locale::En);
    assert_eq!(english.keys().collect::<Vec<_>>(), french.keys().collect::<Vec<_>>());
    for (code, sentence) in &english {
        if !is_code(code) || !quoted(code) {
            wrong.push(format!("nothing uses {code}"));
        }
        assert_eq!(values(sentence), values(&french[code]), "{code} in French");
        wrong.extend(
            values(sentence)
                .into_iter()
                .filter(|v| !quoted(v))
                .map(|v| format!("{code} shows {{{v}}}, which nothing provides")),
        );
    }
    assert!(wrong.is_empty(), "in web/messages/en/errors.json: {wrong:#?}");
}

/// `types.gen.ts` only knows `agora-types`: a body defined next to its route would drift unseen.
#[test]
fn what_routes_exchange_is_in_the_contract() {
    let mut routes = Vec::new();
    sources(&root().join("crates/agora-server/src/routes"), &["rs"], &mut routes);
    assert!(routes.len() > 3);
    for (path, code) in routes {
        for name in code.split("struct ").skip(1).filter_map(|s| s.split([' ', '<', '(', ';']).next()) {
            let crosses = ["Body", "Reply", "Json"].iter().any(|with| code.contains(&format!("{with}<{name}>")));
            assert!(!crosses, "move {name} of {} to agora-types", path.display());
        }
    }
}

#[test]
fn the_web_app_has_the_current_types() {
    let out = tempfile::tempdir().unwrap();
    let run = Command::new(env!("CARGO"))
        .args(["test", "--quiet", "--package", "agora-types", "--lib"])
        .current_dir(root())
        .env("TS_RS_EXPORT_DIR", out.path())
        .output()
        .unwrap();
    assert!(run.status.success(), "{}", String::from_utf8_lossy(&run.stderr));
    let read = |dir: &Path| fs::read_to_string(dir.join("types.gen.ts")).unwrap();
    assert!(
        read(out.path()) == read(&root().join("web/src/lib")),
        "run `cargo test -p agora-types` and commit web/src/lib/types.gen.ts"
    );
}
