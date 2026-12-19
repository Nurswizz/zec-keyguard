use std::{fs, path::Path};

use assert_cmd::Command;
use tempfile::tempdir;

const SEED: &str = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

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
    let out = keyguard(dir.path()).arg("--json").assert().code(1).get_output().stdout.clone();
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
