//! Finds the command line tools installed on this machine.

use std::fs::File;
use std::io::Read;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};

/// Where installers put their programs, under the home directory. They come before `PATH`, which a service does not
/// inherit and where terminals like to slip their own wrappers.
const USER_DIRS: &[&str] = &[".local/bin", ".bun/bin", ".npm-global/bin", ".grok/bin"];
const SYSTEM_DIRS: &[&str] = &["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"];

/// The tools are native programs, Node scripts or, for Muse, a launcher of 30 KB. A short shell script that bears their
/// name belongs to a terminal or a version manager, and would look for the tool where the sandbox forbids it.
const WRAPPER_MAX: u64 = 16_000;

#[derive(Debug, Clone, PartialEq)]
pub(super) struct Installed {
    pub program: PathBuf,
    /// Passed before the arguments, when the program is Node.
    pub script: Option<PathBuf>,
    /// Beginnings of the paths the tool is made of, links included.
    pub files: Vec<PathBuf>,
    /// Same, for the programs it runs. Links resolved: the system only knows real paths.
    pub programs: Vec<PathBuf>,
}

/// `variable` names the environment variable that settles the question.
pub(super) fn find(name: &str, variable: &str, home: &Path) -> Option<Installed> {
    let path = std::env::var_os("PATH").unwrap_or_default();
    let dirs: Vec<PathBuf> = USER_DIRS
        .iter()
        .map(|dir| home.join(dir))
        .chain(SYSTEM_DIRS.iter().map(PathBuf::from))
        .chain(std::env::split_paths(&path))
        .collect();
    match std::env::var_os(variable) {
        Some(chosen) => inspect(Path::new(&chosen), &dirs),
        None => find_in(name, &dirs),
    }
}

fn find_in(name: &str, dirs: &[PathBuf]) -> Option<Installed> {
    dirs.iter().find_map(|dir| inspect(&dir.join(name), dirs))
}

fn inspect(path: &Path, dirs: &[PathBuf]) -> Option<Installed> {
    let real = path.canonicalize().ok()?;
    let found = real.metadata().ok()?;
    if !found.is_file() || found.permissions().mode() & 0o111 == 0 {
        return None;
    }
    let mut head = Vec::new();
    File::open(&real).ok()?.take(128).read_to_end(&mut head).ok()?;
    let head = String::from_utf8_lossy(&head);
    let shebang = head.strip_prefix("#!").and_then(|rest| rest.lines().next()).unwrap_or_default();

    if shebang.split(['/', ' ']).any(|word| word == "node") {
        let node = find_in("node", dirs)?;
        let package = package(&real);
        return Some(Installed {
            files: [&[path.to_owned(), package.clone()], &*node.files].concat(),
            programs: [&[package], &*node.programs].concat(),
            program: node.program,
            script: Some(real),
        });
    }
    if shebang.trim_end().ends_with("sh") && found.len() < WRAPPER_MAX {
        return None;
    }
    Some(Installed {
        program: path.to_owned(),
        script: None,
        files: vec![path.to_owned(), real.clone()],
        programs: vec![real],
    })
}

/// `…/node_modules/@scope/name` for a script of that package: its native program lives there too, or right beside.
fn package(script: &Path) -> PathBuf {
    let is_modules = |dir: Option<&Path>| dir.and_then(Path::file_name).is_some_and(|name| name == "node_modules");
    let is_scope = |dir: &Path| dir.file_name().is_some_and(|name| name.to_string_lossy().starts_with('@'));
    script
        .ancestors()
        .find(|dir| {
            dir.parent().is_some_and(|parent| {
                (is_modules(Some(parent)) && !is_scope(dir)) || (is_scope(parent) && is_modules(parent.parent()))
            })
        })
        .unwrap_or(script)
        .to_owned()
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::os::unix::fs::symlink;

    use super::*;

    fn program(path: &Path, content: &str) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, content).unwrap();
        fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
    }

    #[test]
    fn wrappers_are_skipped_and_launchers_kept() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let dirs = [root.join("wrappers"), root.join("empty"), root.join("bin")];
        program(&dirs[0].join("claude"), "#!/usr/bin/env bash\nexec elsewhere \"$@\"\n");
        assert_eq!(find_in("claude", &dirs), None);

        program(&dirs[2].join("claude"), "\u{7f}ELF");
        assert_eq!(find_in("claude", &dirs).unwrap().program, dirs[2].join("claude"));

        program(&dirs[0].join("muse"), &format!("#!/usr/bin/env bash\n{}", "# launcher\n".repeat(3000)));
        assert_eq!(find_in("muse", &dirs).unwrap().program, dirs[0].join("muse"));

        fs::write(dirs[2].join("grok"), "not executable").unwrap();
        assert_eq!(find_in("grok", &dirs), None);
    }

    #[test]
    fn a_node_script_runs_with_node_and_brings_its_package() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let bin = root.join("bin");
        let package = root.join("lib/node_modules/@openai/codex");
        program(&package.join("bin/codex.js"), "#!/usr/bin/env node\n");
        fs::create_dir_all(&bin).unwrap();
        symlink(package.join("bin/codex.js"), bin.join("codex")).unwrap();
        assert_eq!(find_in("codex", std::slice::from_ref(&bin)), None, "no node, no tool");

        program(&bin.join("node"), "\u{7f}ELF");
        let found = find_in("codex", std::slice::from_ref(&bin)).unwrap();
        assert_eq!(found.program, bin.join("node"));
        assert_eq!(found.script, Some(package.join("bin/codex.js")));
        assert_eq!(found.programs, [package, bin.join("node")]);
    }
}
