use std::{fs, path::Path};

use assert_cmd::Command;
use tempfile::tempdir;

const SEED: &str =
    "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

fn keyguard(dir: &Path) -> Command {
    let mut cmd = Command::cargo_bin("keyguard").unwrap();
    cmd.arg(dir);
    cmd
}

#[test]
fn clean_tree_exits_zero() {
    let dir = tempdir().unwrap();
    fs::write(dir.path().join("a.txt"), "nothing here").unwrap();
    keyguard(dir.path()).assert().code(0);
}

#[test]
fn a_leak_exits_one_and_is_reported_without_the_secret() {
    let dir = tempdir().unwrap();
    fs::write(dir.path().join(".env"), format!("A=1\nSEED=\"{SEED}\"\n")).unwrap();
    let out = keyguard(dir.path())
        .arg("--json")
        .assert()
        .code(1)
        .get_output()
        .stdout
        .clone();
    let report: serde_json::Value = serde_json::from_slice(&out).unwrap();
    assert_eq!(report[0]["kind"], "seed_phrase");
    assert_eq!(report[0]["severity"], "critical");
    assert_eq!(report[0]["line"], 2);
    assert!(report[0]["path"].as_str().unwrap().ends_with(".env"));
    assert!(!String::from_utf8(out).unwrap().contains("abandon"));
}

#[test]
fn keyguardignore_skips_files() {
    let dir = tempdir().unwrap();
    fs::write(dir.path().join("vectors.txt"), SEED).unwrap();
    fs::write(dir.path().join(".keyguardignore"), "vectors.txt\n").unwrap();
    keyguard(dir.path()).assert().code(0);
}

#[test]
fn a_missing_path_exits_two() {
    keyguard(Path::new("/no/such/path")).assert().code(2);
}

#[test]
fn json_matches_the_web_contract_with_a_relative_path() {
    let dir = tempdir().unwrap();
    fs::create_dir(dir.path().join("config")).unwrap();
    fs::write(dir.path().join("config/seed.txt"), SEED).unwrap();
    keyguard(dir.path()).arg("--json").assert().code(1).stdout(
        "[{\"path\":\"config/seed.txt\",\"line\":1,\"kind\":\"seed_phrase\",\"severity\":\"critical\"}]\n",
    );
    keyguard(&dir.path().join("config/seed.txt"))
        .assert()
        .code(1)
        .stdout("seed.txt:1: critical seed_phrase\n1 leak found, 1 file scanned\n");
}

#[test]
fn gitignored_files_and_the_git_directory_are_skipped() {
    let dir = tempdir().unwrap();
    fs::create_dir(dir.path().join(".git")).unwrap();
    fs::write(dir.path().join(".git/COMMIT_EDITMSG"), SEED).unwrap();
    fs::write(dir.path().join("local.txt"), SEED).unwrap();
    fs::write(dir.path().join(".gitignore"), "local.txt\n").unwrap();
    keyguard(dir.path())
        .arg("--json")
        .assert()
        .code(0)
        .stdout("[]\n");
}

#[test]
fn binary_files_are_skipped_and_large_ones_are_mentioned() {
    let dir = tempdir().unwrap();
    fs::write(dir.path().join("a.bin"), format!("\0{SEED}")).unwrap();
    let large = fs::File::create(dir.path().join("large.txt")).unwrap();
    large.set_len(zec_keyguard::MAX_FILE_BYTES + 1).unwrap();
    let out = keyguard(dir.path())
        .assert()
        .code(0)
        .get_output()
        .stderr
        .clone();
    assert!(String::from_utf8(out).unwrap().contains("large.txt"));
}

#[cfg(unix)]
#[test]
fn an_unreadable_file_is_an_error_not_a_clean_result() {
    use std::os::unix::fs::PermissionsExt;

    let dir = tempdir().unwrap();
    let locked = dir.path().join("locked.txt");
    fs::write(&locked, SEED).unwrap();
    fs::set_permissions(&locked, fs::Permissions::from_mode(0o000)).unwrap();
    let out = keyguard(dir.path())
        .assert()
        .code(2)
        .get_output()
        .stderr
        .clone();
    let shown = String::from_utf8(out).unwrap();
    assert!(shown.contains("locked.txt"), "{shown}");
    assert!(!shown.contains(dir.path().to_str().unwrap()), "{shown}");

    fs::write(dir.path().join("leak.txt"), SEED).unwrap();
    keyguard(dir.path()).assert().code(1);
}

#[test]
fn a_secret_in_a_file_name_is_found_but_not_shown() {
    let dir = tempdir().unwrap();
    fs::write(dir.path().join(format!("{SEED}.txt")), "").unwrap();
    let out = keyguard(dir.path()).assert().code(1).get_output().clone();
    assert!(!String::from_utf8(out.stdout).unwrap().contains("abandon"));
}

#[test]
fn a_secret_given_as_an_argument_is_not_echoed() {
    for args in [vec![SEED], SEED.split(' ').collect()] {
        let out = Command::cargo_bin("keyguard")
            .unwrap()
            .args(args)
            .assert()
            .code(2)
            .get_output()
            .clone();
        assert!(!String::from_utf8(out.stderr).unwrap().contains("abandon"));
    }
}
