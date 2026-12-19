use std::{fs, path::Path, process};

use assert_cmd::Command;
use serde_json::{Value, json};
use tempfile::{TempDir, tempdir};

const SEED: &str =
    "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const OTHER_SEED: &str = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon art";

/// Keeps the machine's git config out of the tests.
const GIT_ENV: [(&str, &str); 6] = [
    ("GIT_CONFIG_GLOBAL", "/dev/null"),
    ("GIT_CONFIG_NOSYSTEM", "1"),
    ("GIT_AUTHOR_NAME", "Test Author"),
    ("GIT_AUTHOR_EMAIL", "author@example.com"),
    ("GIT_COMMITTER_NAME", "Test Author"),
    ("GIT_COMMITTER_EMAIL", "author@example.com"),
];

struct Repo(TempDir);

impl Repo {
    fn new() -> Self {
        let repo = Repo(tempdir().unwrap());
        repo.git(&["init", "-q", "-b", "main"]);
        repo
    }

    fn path(&self) -> &Path {
        self.0.path()
    }

    fn git(&self, args: &[&str]) -> String {
        let out = process::Command::new("git")
            .current_dir(self.path())
            .envs(GIT_ENV)
            .args(args)
            .output()
            .unwrap();
        assert!(out.status.success(), "git {args:?}: {out:?}");
        String::from_utf8(out.stdout).unwrap().trim().to_owned()
    }

    fn write(&self, name: &str, content: impl AsRef<[u8]>) {
        let file = self.path().join(name);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(file, content).unwrap();
    }

    fn remove(&self, name: &str) {
        fs::remove_file(self.path().join(name)).unwrap();
    }

    /// Commits everything, ignored files too, and returns the commit.
    fn commit(&self) -> String {
        self.git(&["add", "-A", "-f"]);
        self.git(&["commit", "-q", "-m", "change"]);
        self.git(&["rev-parse", "HEAD"])
    }

    fn history(&self) -> (i32, Value) {
        let out = keyguard(self.path())
            .args(["--history", "--json"])
            .output()
            .unwrap();
        (
            out.status.code().unwrap(),
            serde_json::from_slice(&out.stdout).unwrap(),
        )
    }
}

fn keyguard(path: &Path) -> Command {
    let mut cmd = Command::cargo_bin("keyguard").unwrap();
    cmd.envs(GIT_ENV).arg(path);
    cmd
}

fn seed_at(path: &str, line: usize, commit: &str) -> Value {
    json!({"path": path, "line": line, "kind": "seed_phrase", "severity": "critical", "commit": commit})
}

#[test]
fn a_tracked_file_is_scanned_even_if_gitignored() {
    let repo = Repo::new();
    repo.write("config/.env", SEED);
    repo.commit();
    repo.write(".gitignore", ".env\nlocal.txt\n");
    repo.write("local.txt", SEED);
    keyguard(repo.path())
        .arg("--json")
        .assert()
        .code(1)
        .stdout("[{\"path\":\"config/.env\",\"line\":1,\"kind\":\"seed_phrase\",\"severity\":\"critical\"}]\n");

    repo.write(".keyguardignore", "/config/\n");
    keyguard(repo.path()).assert().code(0);
}

#[test]
fn a_tracked_file_missing_from_the_disk_is_not_an_error() {
    let repo = Repo::new();
    repo.write(".env", SEED);
    repo.commit();
    repo.remove(".env");
    keyguard(repo.path()).assert().code(0).stderr("");
}

#[test]
fn a_deleted_key_is_found_only_with_history() {
    let repo = Repo::new();
    repo.write("readme.txt", "hello");
    repo.commit();
    repo.write(".env", format!("A=1\nSEED=\"{SEED}\"\n"));
    let leaked = repo.commit();
    repo.write(".env", format!("A=1\nB=2\nSEED=\"{SEED}\"\n"));
    repo.commit();
    repo.remove(".env");
    repo.commit();

    keyguard(repo.path()).assert().code(0);
    assert_eq!(repo.history(), (1, json!([seed_at(".env", 2, &leaked)])));
    keyguard(repo.path())
        .arg("--history")
        .assert()
        .code(1)
        .stdout(format!(
            ".env:2: critical seed_phrase (commit {})\n1 leak found, 1 file and 3 versions in git history scanned\n",
            &leaked[..10]
        ));
}

#[test]
fn a_key_still_in_the_working_tree_is_reported_once() {
    let repo = Repo::new();
    repo.write("old.env", SEED);
    repo.commit();
    repo.git(&["mv", "old.env", "new.env"]);
    repo.write("new.env", format!("\n\n{SEED}"));
    repo.commit();
    let finding =
        json!({"path": "new.env", "line": 3, "kind": "seed_phrase", "severity": "critical"});
    assert_eq!(repo.history(), (1, json!([finding])));
}

#[test]
fn a_replaced_key_is_reported_from_history_next_to_the_new_one() {
    let repo = Repo::new();
    repo.write(".env", SEED);
    let leaked = repo.commit();
    repo.write(".env", OTHER_SEED);
    repo.commit();
    let (_, findings) = repo.history();
    assert_eq!(findings.as_array().unwrap().len(), 2);
    assert_eq!(findings[0].get("commit"), None);
    assert_eq!(findings[1], seed_at(".env", 1, &leaked));
}

#[test]
fn the_same_content_is_reported_at_each_path() {
    let repo = Repo::new();
    repo.write("a.txt", SEED);
    let first = repo.commit();
    repo.git(&["mv", "a.txt", "b.txt"]);
    let second = repo.commit();
    repo.remove("b.txt");
    repo.commit();
    let expected = json!([seed_at("a.txt", 1, &first), seed_at("b.txt", 1, &second)]);
    assert_eq!(repo.history(), (1, expected));
}

#[test]
fn other_branches_are_scanned() {
    let repo = Repo::new();
    repo.write("a.txt", "clean");
    repo.commit();
    repo.git(&["checkout", "-q", "-b", "feature"]);
    repo.write("key.txt", SEED);
    let leaked = repo.commit();
    repo.git(&["checkout", "-q", "main"]);
    assert_eq!(repo.history(), (1, json!([seed_at("key.txt", 1, &leaked)])));
}

#[test]
fn a_key_added_while_merging_is_found() {
    let repo = Repo::new();
    repo.write("a.txt", "base");
    repo.commit();
    repo.git(&["checkout", "-q", "-b", "feature"]);
    repo.write("a.txt", "theirs");
    repo.commit();
    repo.git(&["checkout", "-q", "main"]);
    repo.write("a.txt", "ours");
    repo.commit();
    repo.git(&["merge", "-q", "-s", "ours", "--no-commit", "feature"]);
    repo.write("a.txt", SEED);
    let merge = repo.commit();
    repo.write("a.txt", "clean");
    repo.commit();
    assert_eq!(repo.history(), (1, json!([seed_at("a.txt", 1, &merge)])));
}

// macOS and Windows refuse to create the name that is not UTF-8.
#[cfg(target_os = "linux")]
#[test]
fn odd_file_names_are_handled() {
    use std::{ffi::OsStr, os::unix::ffi::OsStrExt};

    let repo = Repo::new();
    let names: [&[u8]; 5] = [
        b"with space.txt",
        b"new\nline.txt",
        b"-n",
        b":colon",
        b"caf\xe9.txt",
    ];
    let file = |name| repo.path().join(OsStr::from_bytes(name));
    for name in names {
        fs::write(file(name), SEED).unwrap();
    }
    let leaked = repo.commit();
    repo.write(".gitignore", "*");

    let shown = |findings: &Value| {
        let mut paths: Vec<String> = findings
            .as_array()
            .unwrap()
            .iter()
            .map(|f| f["path"].as_str().unwrap().to_owned())
            .collect();
        paths.sort();
        paths
    };
    let expected = [
        "-n",
        ":colon",
        "caf\u{fffd}.txt",
        "new\nline.txt",
        "with space.txt",
    ];
    let (_, tracked) = repo.history();
    assert_eq!(shown(&tracked), expected);
    assert_eq!(tracked[0].get("commit"), None);

    for name in names {
        fs::remove_file(file(name)).unwrap();
    }
    let (_, deleted) = repo.history();
    assert_eq!(shown(&deleted), expected);
    assert_eq!(deleted[0]["commit"], *leaked);

    let out = keyguard(repo.path()).arg("--history").output().unwrap();
    let human = String::from_utf8(out.stdout).unwrap();
    assert!(human.contains(r"new\nline.txt:1:"), "{human}");
}

#[test]
fn keyguardignore_applies_to_history() {
    let repo = Repo::new();
    repo.write("tests/deep/vectors.txt", SEED);
    repo.write("docs/example.txt", SEED);
    repo.commit();
    repo.git(&["rm", "-q", "-r", "tests", "docs"]);
    repo.write(".keyguardignore", "/tests/\n");
    repo.write("docs/.keyguardignore", "example.*\n");
    repo.commit();
    assert_eq!(repo.history(), (0, json!([])));
}

#[test]
fn a_subdirectory_or_a_file_limits_the_history() {
    let repo = Repo::new();
    repo.write("app/.env", SEED);
    repo.write("other/.env", SEED);
    let leaked = repo.commit();
    repo.write("app/.env", "clean");
    repo.write("other/.env", "clean");
    repo.commit();
    for path in ["app", "app/.env"] {
        let out = keyguard(&repo.path().join(path))
            .args(["--history", "--json"])
            .output()
            .unwrap();
        let findings: Value = serde_json::from_slice(&out.stdout).unwrap();
        assert_eq!(findings, json!([seed_at(".env", 1, &leaked)]), "{path}");
    }
}

#[test]
fn binary_and_large_versions_are_skipped() {
    let repo = Repo::new();
    repo.write("a.bin", format!("\0{SEED}"));
    let mut large = vec![b'\n'; zec_keyguard::MAX_FILE_BYTES as usize];
    large.extend(SEED.bytes());
    repo.write("large.txt", large);
    repo.write("z.txt", SEED);
    let leaked = repo.commit();
    repo.git(&["rm", "-q", "a.bin", "large.txt", "z.txt"]);
    repo.git(&["commit", "-q", "-m", "clean"]);

    assert_eq!(repo.history(), (1, json!([seed_at("z.txt", 1, &leaked)])));
    let out = keyguard(repo.path()).arg("--history").output().unwrap();
    let stderr = String::from_utf8(out.stderr).unwrap();
    assert!(stderr.contains("large.txt"), "{stderr}");
    assert!(!stderr.contains("a.bin"), "{stderr}");
}

#[test]
fn a_shallow_clone_gives_a_warning() {
    let repo = Repo::new();
    repo.write("a.txt", SEED);
    repo.commit();
    repo.write("a.txt", "clean");
    repo.commit();
    let clone = tempdir().unwrap();
    let url = format!("file://{}", repo.path().display());
    let target = clone.path().to_str().unwrap();
    repo.git(&["clone", "-q", "--depth", "1", &url, target]);
    let out = keyguard(clone.path()).arg("--history").assert().code(0);
    let stderr = String::from_utf8(out.get_output().stderr.clone()).unwrap();
    assert!(stderr.contains("shallow"), "{stderr}");
}

#[test]
fn history_without_a_repository_or_git_exits_two() {
    let dir = tempdir().unwrap();
    fs::write(dir.path().join("a.txt"), SEED).unwrap();
    let fails = |cmd: &mut Command, message: &str| {
        let out = cmd.arg("--history").assert().code(2).get_output().clone();
        let stderr = String::from_utf8(out.stderr).unwrap();
        assert!(stderr.contains(message), "{stderr}");
        assert!(out.stdout.is_empty());
    };
    fails(&mut keyguard(dir.path()), "not a git repository");
    fails(keyguard(dir.path()).env("PATH", ""), "git was not found");
}

#[test]
fn without_git_a_repository_is_scanned_with_a_warning() {
    let repo = Repo::new();
    repo.write("a.txt", SEED);
    let out = keyguard(repo.path()).env("PATH", "").assert().code(1);
    let stderr = String::from_utf8(out.get_output().stderr.clone()).unwrap();
    assert!(stderr.contains("git was not found"), "{stderr}");
}

#[test]
fn a_repository_without_commits_is_clean() {
    assert_eq!(Repo::new().history(), (0, json!([])));
}

#[test]
fn no_output_shows_a_secret_or_commit_data() {
    let repo = Repo::new();
    repo.write(&format!("{SEED}.txt"), SEED);
    repo.git(&["add", "-A"]);
    repo.git(&["commit", "-q", "-m", &format!("private message {SEED}")]);
    repo.git(&["branch", &SEED.replace(' ', "-")]);
    repo.remove(&format!("{SEED}.txt"));
    repo.commit();
    for args in [&["--history"][..], &["--history", "--json"]] {
        let out = keyguard(repo.path()).args(args).assert().code(1);
        let out = out.get_output();
        let shown = String::from_utf8([&out.stdout[..], &out.stderr].concat()).unwrap();
        for hidden in ["abandon", "private message", "Author", "example.com"] {
            assert!(!shown.contains(hidden), "{shown}");
        }
    }
}

#[cfg(unix)]
#[test]
fn a_hostile_repository_runs_no_code() {
    use std::os::unix::fs::PermissionsExt;

    let repo = Repo::new();
    repo.write(".gitattributes", "* diff=evil filter=evil\n");
    repo.write("a.txt", SEED);
    repo.commit();
    repo.write("a.txt", "clean");
    repo.commit();

    let outside = tempdir().unwrap();
    let marker = outside.path().join("ran");
    let script = outside.path().join("evil.sh");
    fs::write(
        &script,
        format!("#!/bin/sh\ntouch '{}'\n", marker.display()),
    )
    .unwrap();
    fs::set_permissions(&script, fs::Permissions::from_mode(0o755)).unwrap();
    let script = script.to_str().unwrap();
    for key in [
        "core.fsmonitor",
        "core.pager",
        "pager.ls-files",
        "pager.rev-list",
        "core.sshCommand",
        "diff.external",
        "diff.evil.command",
        "diff.evil.textconv",
        "filter.evil.smudge",
        "filter.evil.clean",
        "gpg.program",
    ] {
        repo.git(&["config", key, script]);
    }
    repo.git(&["config", "log.showSignature", "true"]);
    // A partial clone fetches missing objects on demand, with a command of the repository's choice.
    repo.git(&["config", "protocol.ext.allow", "always"]);
    repo.git(&["config", "remote.origin.url", &format!("ext::{script}")]);
    repo.git(&["config", "remote.origin.promisor", "true"]);
    let blob = repo.git(&["rev-parse", "HEAD:a.txt"]);
    fs::remove_file(
        repo.path()
            .join(format!(".git/objects/{}/{}", &blob[..2], &blob[2..])),
    )
    .unwrap();

    let out = keyguard(repo.path()).arg("--history").assert().code(1);
    let stderr = String::from_utf8(out.get_output().stderr.clone()).unwrap();
    assert!(stderr.contains("missing"), "{stderr}");
    assert!(!marker.exists());

    // The trap itself works: plain git falls into it.
    let _ = process::Command::new("git")
        .current_dir(repo.path())
        .envs(GIT_ENV)
        .args(["cat-file", "-p", &blob])
        .output();
    assert!(marker.exists());
}

#[test]
fn sarif_names_the_commit_of_a_key_from_the_history() {
    let repo = Repo::new();
    repo.write(".env", SEED);
    let leaked = repo.commit();
    repo.write(".env", "clean");
    repo.commit();
    let out = keyguard(repo.path())
        .args(["--history", "--sarif"])
        .assert()
        .code(1);
    let log: Value = serde_json::from_slice(&out.get_output().stdout).unwrap();
    let result = &log["runs"][0]["results"][0];
    assert_eq!(result["properties"]["commit"], *leaked);
    let message = result["message"]["text"].as_str().unwrap();
    assert!(message.contains(&leaked[..10]), "{message}");
}

fn staged(repo: &Repo) -> Command {
    let mut cmd = keyguard(repo.path());
    cmd.args(["--staged", "--json"]);
    cmd
}

#[test]
fn only_staged_content_is_scanned_before_a_commit() {
    let repo = Repo::new();
    repo.write("old.txt", SEED);
    repo.commit();
    repo.write("unstaged.txt", SEED);
    staged(&repo).assert().code(0).stdout("[]\n");

    // What is staged counts, even if the file on disk is clean again.
    repo.write("app/.env", format!("A=1\nSEED={SEED}\n"));
    repo.git(&["add", "app/.env"]);
    repo.write("app/.env", "A=1\n");
    staged(&repo).assert().code(1).stdout(
        "[{\"path\":\"app/.env\",\"line\":2,\"kind\":\"seed_phrase\",\"severity\":\"critical\"}]\n",
    );

    repo.write(".keyguardignore", "/app/\n");
    staged(&repo).assert().code(0);
}

#[test]
fn staged_works_for_the_first_commit_and_for_a_deleted_file() {
    let repo = Repo::new();
    repo.write("a.txt", SEED);
    repo.git(&["add", "-A"]);
    staged(&repo).assert().code(1);

    repo.commit();
    repo.git(&["rm", "-q", "a.txt"]);
    staged(&repo).assert().code(0);
}

#[test]
fn a_baseline_works_for_staged_content_and_the_history() {
    let repo = Repo::new();
    repo.write(".env", SEED);
    repo.git(&["add", "-A"]);
    keyguard(repo.path())
        .args(["--staged", "--write-baseline"])
        .assert()
        .code(0);
    staged(&repo)
        .assert()
        .code(0)
        .stdout("[]\n")
        .stderr("1 accepted finding hidden by .keyguard-baseline\n");
    repo.commit();

    repo.write(".env", OTHER_SEED);
    repo.git(&["add", "-A"]);
    staged(&repo).assert().code(1).stderr("");
    let leaked = repo.commit();
    repo.write(".env", "clean");
    repo.commit();
    assert_eq!(repo.history(), (1, json!([seed_at(".env", 1, &leaked)])));

    keyguard(repo.path())
        .args(["--history", "--write-baseline"])
        .assert()
        .code(0);
    assert_eq!(repo.history(), (0, json!([])));
}

#[cfg(unix)]
#[test]
fn as_a_hook_it_stops_a_commit_with_a_key() {
    use std::os::unix::fs::PermissionsExt;

    let repo = Repo::new();
    repo.write("a.txt", "clean");
    repo.commit();
    let bin = assert_cmd::cargo::cargo_bin("keyguard");
    repo.write(
        ".git/hooks/pre-commit",
        format!("#!/bin/sh\nexec '{}' --staged\n", bin.display()),
    );
    let hook = repo.path().join(".git/hooks/pre-commit");
    fs::set_permissions(hook, fs::Permissions::from_mode(0o755)).unwrap();
    let commit = |args: &[&str]| {
        process::Command::new("git")
            .current_dir(repo.path())
            .envs(GIT_ENV)
            .args(["commit", "-q", "-m", "change"])
            .args(args)
            .output()
            .unwrap()
            .status
            .success()
    };

    // With -a git stages into a temporary index, which only the hook is told about.
    repo.write("a.txt", SEED);
    assert!(!commit(&["-a"]));
    repo.write("a.txt", "still clean");
    assert!(commit(&["-a"]));
}

#[test]
fn staged_and_history_do_not_mix() {
    let repo = Repo::new();
    staged(&repo).arg("--history").assert().code(2);
}
