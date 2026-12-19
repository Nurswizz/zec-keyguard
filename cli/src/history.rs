use std::collections::{HashMap, HashSet};

use anyhow::Result;

use crate::{
    Finding, Hit, Report,
    git::{Blob, Blobs, Repository, to_path},
    scan_text,
    tree::{KeyguardIgnore, redact, scan_bytes},
    wallet::wallet_file,
};

/// Adds the secrets that are in old versions of the files but not among the findings of `report`.
pub fn scan_history(repo: &Repository, report: &mut Report) {
    if repo.shallow {
        report.warnings.push(
            "this is a shallow clone, so older commits were not scanned (git fetch --unshallow gets them)"
                .to_owned(),
        );
    }
    if let Err(error) = scan_versions(repo, report) {
        report
            .errors
            .push(format!("the git history was not fully scanned: {error:#}"));
    }
}

fn scan_versions(repo: &Repository, report: &mut Report) -> Result<()> {
    let mut ignored = KeyguardIgnore::new(repo.dir.canonicalize()?);
    let mut blobs = Blobs::open(repo)?;
    let mut scanned: HashMap<String, Vec<Hit>> = HashMap::new();
    let mut reported = HashSet::new();
    let mut missing = 0;

    repo.versions(|version| {
        // As in a normal scan, a file named by the user is never ignored.
        if repo.file.is_none() && ignored.matches(&to_path(&version.path)) {
            return Ok(());
        }
        let name = String::from_utf8_lossy(&version.path).into_owned();
        if !scanned.contains_key(&version.blob) {
            let hits = match blobs.read(&version.blob)? {
                Blob::Content(bytes) => scan_bytes(&name, &bytes).inspect(|_| report.versions += 1),
                Blob::TooLarge(start) => {
                    let commit = short_commit(&version.commit);
                    report
                        .skipped
                        .push(format!("{} (commit {commit})", redact(name.clone())));
                    wallet_file(&name, &start).map(|hit| vec![hit])
                }
                Blob::Missing => {
                    missing += 1;
                    None
                }
            };
            scanned.insert(version.blob.clone(), hits.unwrap_or_default());
        }

        for &Hit { line, kind, id } in scan_text(&name).iter().chain(&scanned[&version.blob]) {
            if !report.secrets.contains(&id) && reported.insert((version.path.clone(), id)) {
                report.findings.push(Finding {
                    path: redact(name.clone()),
                    line,
                    kind,
                    severity: kind.severity(),
                    commit: Some(version.commit.clone()),
                    id,
                });
            }
        }
        Ok(())
    })?;

    if missing > 0 {
        report.errors.push(format!(
            "{missing} old file versions are missing from this clone and were not scanned"
        ));
    }
    Ok(())
}

/// Scans what the next commit would contain, not the files on disk.
pub fn scan_staged(repo: &Repository) -> Result<Report> {
    let mut report = Report::default();
    let mut ignored = KeyguardIgnore::new(repo.dir.canonicalize()?);
    let mut blobs = Blobs::open(repo)?;
    for (blob, path) in repo.staged()? {
        if repo.file.is_none() && ignored.matches(&to_path(&path)) {
            continue;
        }
        let name = String::from_utf8_lossy(&path);
        match blobs.read(&blob)? {
            Blob::Content(bytes) => report.scan(&name, &bytes, true),
            Blob::TooLarge(start) => report.scan(&name, &start, false),
            Blob::Missing => report.errors.push(format!(
                "{}: the staged content is missing",
                redact(name.into_owned())
            )),
        }
    }
    Ok(report)
}

/// Enough of a commit id for people to find the commit.
pub fn short_commit(commit: &str) -> &str {
    commit.get(..10).unwrap_or(commit)
}
