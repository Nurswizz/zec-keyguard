use std::{
    io,
    path::{Component, MAIN_SEPARATOR_STR, Path, PathBuf},
};

use serde_json::{Value, json};
use zec_keyguard::{Finding, Kind, Report, Severity, scan_text, short_commit};

use crate::github::from_current_dir;

/// A SARIF 2.1.0 log with the fields that GitHub code scanning reads.
pub fn log(scanned: &Path, report: &Report) -> io::Result<Value> {
    let mut dir = from_current_dir(scanned)?;
    // GitHub needs paths inside the repository.
    if dir.is_absolute() || dir.components().any(|part| part == Component::ParentDir) {
        dir = PathBuf::new();
    }
    let mut kinds: Vec<Kind> = Vec::new();
    for Finding { kind, .. } in &report.findings {
        if !kinds.contains(kind) {
            kinds.push(*kind);
        }
    }
    let rules: Vec<_> = kinds.into_iter().map(rule).collect();
    let results: Vec<_> = report.findings.iter().map(|f| result(&dir, f)).collect();
    Ok(json!({
        "$schema": "https://json.schemastore.org/sarif-2.1.0.json",
        "version": "2.1.0",
        "runs": [{
            "tool": {"driver": {
                "name": "zec-keyguard",
                "informationUri": "https://github.com/Nurswizz/zec-keyguard",
                "semanticVersion": env!("CARGO_PKG_VERSION"),
                "rules": rules,
            }},
            "invocations": [{"executionSuccessful": report.errors.is_empty()}],
            "results": results,
        }],
    }))
}

fn rule(kind: Kind) -> Value {
    let title = format!("Leaked Zcash secret: {kind}");
    // GitHub shows 9.0 and more as critical and 7.0 to 8.9 as high.
    let (effect, score) = match kind.severity() {
        Severity::Critical => ("may be able to spend the funds", "9.5"),
        Severity::High => ("can see payments", "8.0"),
    };
    let help = format!(
        "Whoever has it {effect}. Treat it as leaked: replace it, deleting the line is not enough."
    );
    json!({
        "id": kind,
        "shortDescription": {"text": title},
        "fullDescription": {"text": help},
        "help": {"text": help},
        "defaultConfiguration": {"level": level(kind.severity())},
        "properties": {"tags": ["security"], "security-severity": score},
    })
}

fn result(dir: &Path, finding: &Finding) -> Value {
    let Finding {
        path,
        line,
        kind,
        severity,
        commit,
        ..
    } = finding;
    let full = dir.join(path).display().to_string();
    // The path of a finding is already checked for secrets, the directory is not.
    let file = if scan_text(&full).is_empty() {
        full.replace(MAIN_SEPARATOR_STR, "/")
    } else {
        path.clone()
    };
    let mut result = json!({
        "ruleId": kind,
        "level": level(*severity),
        "message": {"text": format!("{severity} {kind}. Treat it as leaked: replace it, deleting the line is not enough.")},
        "locations": [{"physicalLocation": {
            "artifactLocation": {"uri": encode(&file)},
            "region": {"startLine": line},
        }}],
    });
    if let Some(commit) = commit {
        result["message"]["text"] = json!(format!(
            "{severity} {kind} in the git history, commit {}. The line is the line in that commit.",
            short_commit(commit)
        ));
        result["properties"] = json!({"commit": commit});
    }
    result
}

fn level(severity: Severity) -> &'static str {
    match severity {
        Severity::Critical => "error",
        Severity::High => "warning",
    }
}

/// Percent-encodes everything but the unreserved characters of RFC 3986 and the slash.
fn encode(path: &str) -> String {
    path.bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' | b'/' => {
                char::from(byte).to_string()
            }
            _ => format!("%{byte:02X}"),
        })
        .collect()
}
