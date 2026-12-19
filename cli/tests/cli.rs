use std::{fs, path::Path};

use assert_cmd::Command;
use tempfile::tempdir;

const SEED: &str =
    "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const UFVK: &str = "uview1cgrqnry478ckvpr0f580t6fsahp0a5mj2e9xl7hv2d2jd4ldzy449mwwk2l9yeuts85wjls6hjtghdsy5vhhvmjdw3jxl3cxhrg3vs296a3czazrycrr5cywjhwc5c3ztfyjdhmz0exvzzeyejamyp0cr9z8f9wj0953fzht0m4lenk94t70ruwgjxag2tvp63wn9ftzhtkh20gyre3w5s24f6wlgqxnjh40gd2lxe75sf3z8h5y2x0atpxcyf9t3em4h0evvsftluruqne6w4sm066sw0qe5y8qg423grple5fftxrqyy7xmqmatv7nzd7tcjadu8f7mqz4l83jsyxy4t8pkayytyk7nrp467ds85knekdkvnd7hqkfer8mnqd7pv";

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

/// The start of a Berkeley DB btree file and one record name, as zcashd writes them.
fn zcashd_wallet() -> Vec<u8> {
    let mut file = vec![0; 12];
    file.extend([0x62, 0x31, 0x05, 0x00]);
    file.resize(4096, 0);
    file.extend(b"\x0emnemonicphrase\x01\x02");
    file
}

#[test]
fn wallet_files_are_found_by_their_content() {
    let dir = tempdir().unwrap();
    let mut zingo = 43u64.to_le_bytes().to_vec();
    zingo.extend([1, 2, 3]);
    fs::write(dir.path().join("backup.bin"), zcashd_wallet()).unwrap();
    fs::write(dir.path().join("zingo-wallet-1.dat"), zingo).unwrap();
    // Only the name or only the database format is not enough.
    fs::write(dir.path().join("zingo-wallet.dat"), "just text").unwrap();
    fs::write(dir.path().join("other.db"), &zcashd_wallet()[..4096]).unwrap();
    keyguard(dir.path()).assert().code(1).stdout(
        "backup.bin:1: critical wallet_file\nzingo-wallet-1.dat:1: critical wallet_file\n2 leaks found, 3 files scanned\n",
    );
}

#[test]
fn a_wallet_file_over_the_size_limit_is_still_found() {
    let dir = tempdir().unwrap();
    let file = dir.path().join("wallet.dat");
    fs::write(&file, zcashd_wallet()).unwrap();
    let large = fs::OpenOptions::new().write(true).open(&file).unwrap();
    large.set_len(zec_keyguard::MAX_FILE_BYTES + 1).unwrap();
    keyguard(dir.path()).arg("--json").assert().code(1);
}

#[test]
fn a_viewing_key_inside_a_binary_database_is_found() {
    let dir = tempdir().unwrap();
    // SQLite puts columns next to each other: here a "uivk1..." would follow.
    let content = [b"SQLite format 3\0", UFVK.as_bytes(), b"uivk1x\0"].concat();
    fs::write(dir.path().join("data.sqlite"), content).unwrap();
    keyguard(dir.path())
        .assert()
        .code(1)
        .stdout("data.sqlite:1: high unified_full_viewing_key\n1 leak found, 1 file scanned\n");
}

#[test]
fn github_annotations_point_at_the_line_in_the_repository() {
    let dir = tempdir().unwrap();
    fs::create_dir_all(dir.path().join("app")).unwrap();
    fs::write(dir.path().join("app/a,b%.env"), format!("\n{SEED}")).unwrap();
    let mut cmd = Command::cargo_bin("keyguard").unwrap();
    let out = cmd
        .current_dir(dir.path())
        .args(["--github", "./app"])
        .assert()
        .code(1)
        .get_output()
        .stdout
        .clone();
    let shown = String::from_utf8(out).unwrap();
    assert!(
        shown.contains("\n::error file=app/a%2Cb%25.env,line=2,title=zec-keyguard::"),
        "{shown}"
    );
    assert!(!shown.contains("abandon"));
}

fn sarif(dir: &Path, args: &[&str]) -> serde_json::Value {
    let out = Command::cargo_bin("keyguard")
        .unwrap()
        .current_dir(dir)
        .arg("--sarif")
        .args(args)
        .output()
        .unwrap();
    assert!(!String::from_utf8_lossy(&out.stdout).contains("abandon"));
    serde_json::from_slice(&out.stdout).unwrap()
}

#[test]
fn sarif_has_a_rule_per_kind_and_uris_from_the_repository_root() {
    let dir = tempdir().unwrap();
    fs::create_dir_all(dir.path().join("app/ключ")).unwrap();
    fs::write(dir.path().join("app/ключ/a b%#?.env"), format!("\n{SEED}")).unwrap();
    fs::write(dir.path().join("app/z.txt"), format!("{SEED}\n\n{UFVK}")).unwrap();

    let log = sarif(dir.path(), &["./app"]);
    assert_eq!(log["version"], "2.1.0");
    let run = &log["runs"][0];
    let rules = run["tool"]["driver"]["rules"].as_array().unwrap();
    let ids: Vec<_> = rules.iter().map(|rule| &rule["id"]).collect();
    assert_eq!(ids, ["seed_phrase", "unified_full_viewing_key"]);

    let shown: Vec<_> = run["results"]
        .as_array()
        .unwrap()
        .iter()
        .map(|result| {
            let place = &result["locations"][0]["physicalLocation"];
            (
                result["ruleId"].as_str().unwrap(),
                result["level"].as_str().unwrap(),
                place["artifactLocation"]["uri"].as_str().unwrap(),
                place["region"]["startLine"].as_u64().unwrap(),
            )
        })
        .collect();
    let encoded = "app/%D0%BA%D0%BB%D1%8E%D1%87/a%20b%25%23%3F.env";
    for expected in [
        ("seed_phrase", "error", encoded, 2),
        ("seed_phrase", "error", "app/z.txt", 1),
        ("unified_full_viewing_key", "warning", "app/z.txt", 3),
    ] {
        assert!(shown.contains(&expected), "{shown:?}");
    }
    assert_eq!(shown.len(), 3);
}

#[test]
fn sarif_paths_stay_relative_when_the_scan_is_outside_the_current_directory() {
    let dir = tempdir().unwrap();
    fs::create_dir(dir.path().join("sub")).unwrap();
    fs::write(dir.path().join("a:b.txt"), SEED).unwrap();
    for path in ["..", dir.path().to_str().unwrap()] {
        let log = sarif(&dir.path().join("sub"), &[path]);
        let place = &log["runs"][0]["results"][0]["locations"][0]["physicalLocation"];
        assert_eq!(place["artifactLocation"]["uri"], "a%3Ab.txt", "{path}");
    }
}

#[test]
fn sarif_hides_a_secret_in_the_scanned_directory_and_in_file_names() {
    let dir = tempdir().unwrap();
    fs::create_dir(dir.path().join(SEED)).unwrap();
    fs::write(dir.path().join(SEED).join(format!("{SEED}.txt")), SEED).unwrap();
    fs::write(dir.path().join(SEED).join("a.txt"), SEED).unwrap();
    let log = sarif(dir.path(), &[SEED]);
    assert_eq!(log["runs"][0]["results"].as_array().unwrap().len(), 3);
}

#[test]
fn sarif_of_a_clean_tree_is_valid_and_empty() {
    let dir = tempdir().unwrap();
    let log = sarif(dir.path(), &["."]);
    assert_eq!(log["runs"][0]["results"], serde_json::json!([]));
}

#[test]
fn sarif_does_not_mix_with_other_outputs() {
    let dir = tempdir().unwrap();
    for other in ["--json", "--github", "--report"] {
        keyguard(dir.path())
            .args(["--sarif", other])
            .assert()
            .code(2);
    }
}

const OTHER_SEED: &str = "zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong";
const BASELINE: &str = ".keyguard-baseline";

/// Exit code, stdout and stderr.
fn run(dir: &Path, args: &[&str]) -> (i32, String, String) {
    let out = keyguard(dir).args(args).output().unwrap();
    (
        out.status.code().unwrap(),
        String::from_utf8(out.stdout).unwrap(),
        String::from_utf8(out.stderr).unwrap(),
    )
}

#[test]
fn a_baseline_hides_accepted_keys_and_nothing_else() {
    let dir = tempdir().unwrap();
    let file = dir.path().join("vectors.txt");
    fs::write(&file, SEED).unwrap();
    let hidden = "1 accepted finding hidden by .keyguard-baseline\n";
    let (code, out, err) = run(dir.path(), &["--write-baseline"]);
    assert_eq!((code, &err[..]), (0, hidden));
    assert!(out.starts_with("0 leaks found"), "{out}");
    let baseline = fs::read_to_string(dir.path().join(BASELINE)).unwrap();
    assert!(
        baseline.ends_with(" seed_phrase vectors.txt\n"),
        "{baseline}"
    );
    assert!(!baseline.contains("abandon"));

    // Another line or notation is the same key.
    fs::write(&file, format!("\n\n{}", SEED.replace(' ', ", "))).unwrap();
    assert_eq!(
        run(dir.path(), &["--json"]),
        (0, "[]\n".into(), hidden.into())
    );

    fs::write(&file, OTHER_SEED).unwrap();
    let (code, out, err) = run(dir.path(), &["--json"]);
    assert_eq!((code, &err[..]), (1, ""));
    assert_eq!(
        out,
        "[{\"path\":\"vectors.txt\",\"line\":1,\"kind\":\"seed_phrase\",\"severity\":\"critical\"}]\n"
    );

    // Accepting one more key keeps the first.
    assert_eq!(run(dir.path(), &["--write-baseline"]).0, 0);
    fs::write(&file, format!("{SEED}\n{OTHER_SEED}\n{SEED}")).unwrap();
    let (code, _, err) = run(dir.path(), &[]);
    assert_eq!(
        (code, &err[..]),
        (0, "3 accepted findings hidden by .keyguard-baseline\n")
    );
}

#[test]
fn no_output_has_the_hash_from_the_baseline() {
    let dir = tempdir().unwrap();
    fs::write(dir.path().join("a.txt"), SEED).unwrap();
    run(dir.path(), &["--write-baseline"]);
    let baseline = fs::read_to_string(dir.path().join(BASELINE)).unwrap();
    let id = baseline.lines().nth(1).unwrap().split(' ').next().unwrap();
    let decimal = u64::from_str_radix(id, 16).unwrap().to_string();
    fs::remove_file(dir.path().join(BASELINE)).unwrap();
    for args in [&[][..], &["--json"], &["--github"], &["--sarif"]] {
        let (code, out, err) = run(dir.path(), args);
        assert_eq!(code, 1);
        for shown in [out, err] {
            assert!(!shown.contains(id) && !shown.contains(&decimal), "{shown}");
        }
    }
}

#[test]
fn a_malformed_baseline_is_an_error_and_is_not_overwritten() {
    let dir = tempdir().unwrap();
    fs::write(dir.path().join("a.txt"), SEED).unwrap();
    run(dir.path(), &["--write-baseline"]);
    let file = dir.path().join(BASELINE);
    let good = fs::read_to_string(&file).unwrap();
    let header = good.lines().next().unwrap();
    for bad in [
        String::new(),
        "{}".to_owned(),
        good.replace("v1", "v2"),
        good.replacen(header, "", 1),
        format!("{good}\n"),
        format!("{good}<<<<<<< HEAD\n"),
        format!("{good}{SEED}\n"),
        format!("{header}\n0123456789abcde\n"),
        format!("{header}\n+123456789abcdef\n"),
    ] {
        fs::write(&file, &bad).unwrap();
        for args in [&[][..], &["--json"], &["--write-baseline"]] {
            let (code, out, err) = run(dir.path(), args);
            assert_eq!((code, &out[..]), (2, ""), "{bad}");
            assert!(err.contains(BASELINE) && !err.contains("abandon"), "{err}");
        }
        assert_eq!(fs::read_to_string(&file).unwrap(), bad);
    }
    fs::write(&file, b"\xff").unwrap();
    assert_eq!(run(dir.path(), &[]).0, 2);
    fs::remove_file(&file).unwrap();
    fs::create_dir(&file).unwrap();
    assert_eq!(run(dir.path(), &[]).0, 2);
}

#[cfg(unix)]
#[test]
fn a_baseline_that_is_a_link_or_unreadable_is_an_error() {
    use std::os::unix::fs::{PermissionsExt, symlink};

    let dir = tempdir().unwrap();
    let file = dir.path().join(BASELINE);
    let target = dir.path().join("target.txt");
    fs::write(&target, "mine").unwrap();
    symlink(&target, &file).unwrap();
    assert_eq!(run(dir.path(), &["--write-baseline"]).0, 2);
    assert_eq!(fs::read_to_string(&target).unwrap(), "mine");

    fs::remove_file(&file).unwrap();
    run(dir.path(), &["--write-baseline"]);
    fs::set_permissions(&file, fs::Permissions::from_mode(0o000)).unwrap();
    assert_eq!(run(dir.path(), &[]).0, 2);
}
