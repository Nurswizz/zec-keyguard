use std::{fs, path::Path};

use anyhow::{Context, Result};
use ignore::WalkBuilder;
use serde::Serialize;

use crate::{Hit, Kind, Severity, scan_text};

/// Larger files are skipped and listed in [`Report::skipped`].
pub const MAX_FILE_BYTES: u64 = 10 * 1024 * 1024;

/// Mirrors `Finding` in web/src/lib/contract.ts.
#[derive(Debug, Serialize)]
pub struct Finding {
    pub path: String,
    pub line: usize,
    pub kind: Kind,
    pub severity: Severity,
}

#[derive(Debug, Default)]
pub struct Report {
    pub findings: Vec<Finding>,
    pub scanned: usize,
    /// Paths of files over [`MAX_FILE_BYTES`].
    pub skipped: Vec<String>,
    /// Files and directories that could not be read.
    pub errors: Vec<String>,
}

pub fn scan_tree(root: &Path) -> Result<Report> {
    // The path is left out of the error: someone may paste a secret here by mistake.
    let root = fs::canonicalize(root).context("cannot open the given path")?;
    let mut report = Report::default();

    let walk = WalkBuilder::new(&root)
        .hidden(false)
        .ignore(false)
        .git_global(false)
        .require_git(false)
        .add_custom_ignore_filename(".keyguardignore")
        .filter_entry(|entry| entry.file_name() != ".git")
        .sort_by_file_name(|a, b| a.cmp(b))
        .build();

    for entry in walk {
        match entry {
            Ok(entry) if entry.file_type().is_some_and(|t| t.is_file()) => {
                scan_file(&root, entry.path(), &mut report)
            }
            Ok(_) => {}
            Err(error) => {
                let prefix = format!("{}/", root.display());
                report
                    .errors
                    .push(redact(error.to_string().replace(&prefix, "")));
            }
        }
    }
    Ok(report)
}

fn scan_file(root: &Path, file: &Path, report: &mut Report) {
    let name = relative(root, file);
    let shown = redact(name.clone());
    report.add(&shown, scan_text(&name));

    if fs::metadata(file).is_ok_and(|meta| meta.len() > MAX_FILE_BYTES) {
        report.skipped.push(shown);
        return;
    }
    match fs::read(file) {
        Ok(bytes) if is_binary(&bytes) => {}
        Ok(bytes) => {
            report.scanned += 1;
            report.add(&shown, scan_text(&String::from_utf8_lossy(&bytes)));
        }
        Err(error) => report.errors.push(format!("{shown}: {error}")),
    }
}

impl Report {
    fn add(&mut self, path: &str, hits: Vec<Hit>) {
        self.findings
            .extend(hits.into_iter().map(|Hit { line, kind }| Finding {
                path: path.to_owned(),
                line,
                kind,
                severity: kind.severity(),
            }));
    }
}

fn relative(root: &Path, file: &Path) -> String {
    let path = match file.strip_prefix(root) {
        Ok(path) if !path.as_os_str().is_empty() => path,
        // The root itself is a file.
        _ => Path::new(file.file_name().unwrap_or_default()),
    };
    path.display().to_string()
}

/// File names can hold secrets too.
fn redact(text: String) -> String {
    if scan_text(&text).is_empty() {
        text
    } else {
        "[name contains a secret]".to_owned()
    }
}

/// The same test git uses: a NUL byte near the start.
fn is_binary(bytes: &[u8]) -> bool {
    bytes.iter().take(8000).any(|&b| b == 0)
}
