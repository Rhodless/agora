//! The promises between the server and the web app that no compiler checks.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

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

fn catalog() -> BTreeMap<String, String> {
    serde_json::from_str(&fs::read_to_string(root().join("web/messages/en/errors.json")).unwrap()).unwrap()
}

fn is_code(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
}

/// The string given to each call of `constructor`, first or after simple arguments.
fn codes_given_to<'a>(constructor: &str, code: &'a str) -> Vec<&'a str> {
    code.match_indices(constructor)
        .filter_map(|(at, _)| {
            let (before, rest) = code[at + constructor.len()..].split_once('"')?;
            // Anything else means that the call holds no string of its own.
            if before.contains(['(', ')', '{', '}', ';']) { None } else { rest.split('"').next() }
        })
        .filter(|s| is_code(s))
        .collect()
}

#[test]
fn every_error_code_has_its_sentence() {
    // ponytail: a code chosen by a `match` before it is given to one of these escapes the scan.
    const CONSTRUCTORS: [&str; 8] = [
        "Note::new(",
        "Error::new(",
        "Error::invalid(",
        "Error::forbidden(",
        "Error::not_found(",
        "Error::conflict(",
        " failed(",
        "limited(",
    ];
    let catalog = catalog();
    let mut missing = BTreeSet::new();
    let mut seen = 0;
    for (path, code) in rust() {
        for found in CONSTRUCTORS.iter().flat_map(|c| codes_given_to(c, &code)) {
            seen += 1;
            if !catalog.contains_key(found) {
                missing.insert(format!("{found} in {}", path.display()));
            }
        }
    }
    assert!(seen > 20, "the scan found only {seen} codes: did the constructors change name?");
    assert!(missing.is_empty(), "add to web/messages/en/errors.json: {missing:#?}");
}

#[test]
fn every_sentence_is_used_and_gets_its_values() {
    let mut files = rust();
    sources(&root().join("web/src"), &["ts", "tsx"], &mut files);
    let quoted =
        |s: &str| files.iter().any(|(_, code)| code.contains(&format!("\"{s}\"")) || code.contains(&format!("'{s}'")));
    let mut wrong = Vec::new();
    for (code, sentence) in catalog() {
        if !is_code(&code) || !quoted(&code) {
            wrong.push(format!("nothing uses {code}"));
        }
        let values = sentence.split('{').skip(1).filter_map(|s| s.split('}').next());
        wrong.extend(values.filter(|v| !quoted(v)).map(|v| format!("{code} shows {{{v}}}, which nothing provides")));
    }
    assert!(wrong.is_empty(), "in web/messages/en/errors.json: {wrong:#?}");
}

#[test]
fn the_web_app_has_the_current_types() {
    let out = tempfile::tempdir().unwrap();
    // `export_to` climbs three folders from the export directory.
    let deep = out.path().join("a/b/c");
    fs::create_dir_all(&deep).unwrap();
    let run = Command::new(env!("CARGO"))
        .args(["test", "--quiet", "--package", "agora-types", "--lib"])
        .current_dir(root())
        .env("TS_RS_EXPORT_DIR", &deep)
        .output()
        .unwrap();
    assert!(run.status.success(), "{}", String::from_utf8_lossy(&run.stderr));
    let read = |base: &Path| fs::read_to_string(base.join("web/src/lib/types.gen.ts")).unwrap();
    assert!(read(out.path()) == read(&root()), "run `cargo test -p agora-types` and commit web/src/lib/types.gen.ts");
}
