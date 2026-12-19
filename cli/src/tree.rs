use std::{
    collections::{HashMap, HashSet},
    fs::{self, File},
    io::{self, ErrorKind, Read},
    path::{MAIN_SEPARATOR_STR, Path, PathBuf},
};

use anyhow::{Context, Result};
use ignore::{Match, WalkBuilder, gitignore::Gitignore};
use serde::Serialize;

use crate::{Hit, Kind, Severity, git::tracked_files, scan_binary, scan_text, wallet::wallet_file};

/// Larger files are skipped and listed in [`Report::skipped`].
pub const MAX_FILE_BYTES: u64 = 10 * 1024 * 1024;

/// Mirrors `Finding` in web/src/lib/contract.ts, which drops `commit`.
#[derive(Debug, Serialize)]
pub struct Finding {
    pub path: String,
    pub line: usize,
    pub kind: Kind,
    pub severity: Severity,
    /// The commit that introduced this version of the file. Set only for findings from the history.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub commit: Option<String>,
    /// The id of the [`Hit`], for the baseline only.
    #[serde(skip)]
    pub(crate) id: u64,
}

#[derive(Debug, Default)]
pub struct Report {
    pub findings: Vec<Finding>,
    pub scanned: usize,
    /// Different file contents scanned in the git history.
    pub versions: usize,
    /// Paths of files over [`MAX_FILE_BYTES`].
    pub skipped: Vec<String>,
    /// Files and directories that could not be read.
    pub errors: Vec<String>,
    pub warnings: Vec<String>,
    /// Ids of the secrets found in the working tree.
    pub(crate) secrets: HashSet<u64>,
}

pub fn scan_tree(path: &Path) -> Result<Report> {
    // The path is left out of the error: someone may paste a secret here by mistake.
    let root = fs::canonicalize(path).context("cannot open the given path")?;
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

    let mut seen = HashSet::new();
    for entry in walk {
        match entry {
            Ok(entry) if entry.file_type().is_some_and(|t| t.is_file()) => {
                scan_file(&root, entry.path(), &mut report);
                seen.insert(entry.into_path());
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

    if root.is_dir() {
        match tracked_files(path) {
            Ok(files) => scan_tracked(&root, &files, seen, &mut report),
            Err(error) if root.ancestors().any(|dir| dir.join(".git").exists()) => {
                report.warnings.push(format!(
                    "committed files that .gitignore matches were not scanned: {error:#}"
                ));
            }
            Err(_) => {}
        }
    }
    Ok(report)
}

/// Scans the tracked files that the walk left out because .gitignore matches them.
fn scan_tracked(root: &Path, files: &[PathBuf], mut seen: HashSet<PathBuf>, report: &mut Report) {
    let mut ignored = KeyguardIgnore::new(root.to_owned());
    for name in files {
        let file = root.join(name);
        if seen.contains(&file) || ignored.matches(name) {
            continue;
        }
        match fs::canonicalize(&file) {
            // A different real path means a symlink, which may lead out of the tree.
            Ok(real) if real == file && file.is_file() => scan_file(root, &file, report),
            Err(error)
                if !matches!(error.kind(), ErrorKind::NotFound | ErrorKind::NotADirectory) =>
            {
                report
                    .errors
                    .push(format!("{}: {error}", redact(relative(root, &file))));
            }
            _ => {}
        }
        seen.insert(file);
    }
}

/// Applies the .keyguardignore files to paths that the walk does not visit and that may be deleted.
pub(crate) struct KeyguardIgnore {
    root: PathBuf,
    rules: HashMap<PathBuf, Gitignore>,
    directories: HashMap<PathBuf, bool>,
}

impl KeyguardIgnore {
    pub fn new(root: PathBuf) -> Self {
        Self {
            root,
            rules: HashMap::new(),
            directories: HashMap::new(),
        }
    }

    /// Takes the path of a file, relative to the root.
    pub fn matches(&mut self, name: &Path) -> bool {
        let file = self.root.join(name);
        file.parent().is_some_and(|dir| self.directory_matches(dir))
            || self.rule_matches(&file, false)
    }

    /// As in git, nothing below an ignored directory can be included again.
    fn directory_matches(&mut self, dir: &Path) -> bool {
        if !dir.starts_with(&self.root) || dir == self.root {
            return false;
        }
        if let Some(&known) = self.directories.get(dir) {
            return known;
        }
        let matches = dir.parent().is_some_and(|dir| self.directory_matches(dir))
            || self.rule_matches(dir, true);
        self.directories.insert(dir.to_owned(), matches);
        matches
    }

    /// The nearest .keyguardignore with a matching rule decides.
    fn rule_matches(&mut self, path: &Path, is_dir: bool) -> bool {
        for dir in path.ancestors().skip(1) {
            let rules = self
                .rules
                .entry(dir.to_owned())
                .or_insert_with(|| Gitignore::new(dir.join(".keyguardignore")).0);
            match rules.matched(path, is_dir) {
                Match::None => {}
                matched => return matched.is_ignore(),
            }
        }
        false
    }
}

fn scan_file(root: &Path, file: &Path, report: &mut Report) {
    let name = relative(root, file);
    match read_start(file) {
        Ok((bytes, whole)) => report.scan(&name, &bytes, whole),
        Err(error) => {
            report.scan(&name, &[], true);
            report.errors.push(format!("{}: {error}", redact(name)));
        }
    }
}

/// The first [`MAX_FILE_BYTES`], and whether that is the whole file.
pub(crate) fn read_start(file: &Path) -> io::Result<(Vec<u8>, bool)> {
    let mut file = File::open(file)?;
    let mut bytes = Vec::new();
    (&mut file).take(MAX_FILE_BYTES).read_to_end(&mut bytes)?;
    let whole = file.read(&mut [0])? == 0;
    Ok((bytes, whole))
}

impl Report {
    /// Scans the name and the content of a file. Of a file over the limit only the start is given.
    pub(crate) fn scan(&mut self, name: &str, content: &[u8], whole: bool) {
        let shown = redact(name.to_owned());
        self.add(&shown, scan_text(name));
        if !whole {
            self.add(&shown, wallet_file(name, content).into_iter().collect());
            self.skipped.push(shown);
        } else if let Some(hits) = scan_bytes(name, content) {
            self.scanned += 1;
            self.add(&shown, hits);
        }
    }

    fn add(&mut self, path: &str, hits: Vec<Hit>) {
        for Hit { line, kind, id } in hits {
            self.secrets.insert(id);
            self.findings.push(Finding {
                path: path.to_owned(),
                line,
                kind,
                severity: kind.severity(),
                commit: None,
                id,
            });
        }
    }
}

fn relative(root: &Path, file: &Path) -> String {
    let path = match file.strip_prefix(root) {
        Ok(path) if !path.as_os_str().is_empty() => path,
        // The root itself is a file.
        _ => Path::new(file.file_name().unwrap_or_default()),
    };
    path.display().to_string().replace(MAIN_SEPARATOR_STR, "/")
}

/// File names can hold secrets too.
pub(crate) fn redact(text: String) -> String {
    if scan_text(&text).is_empty() {
        text
    } else {
        "[name contains a secret]".to_owned()
    }
}

/// Returns nothing for binary content without a key. The test for binary is the one git uses: a NUL
/// byte near the start.
pub(crate) fn scan_bytes(name: &str, bytes: &[u8]) -> Option<Vec<Hit>> {
    if !bytes.iter().take(8000).any(|&b| b == 0) {
        return Some(scan_text(&String::from_utf8_lossy(bytes)));
    }
    let hits = match wallet_file(name, bytes) {
        Some(hit) => vec![hit],
        None => scan_binary(bytes),
    };
    (!hits.is_empty()).then_some(hits)
}

#[cfg(test)]
mod tests {
    use tempfile::tempdir;

    use super::*;

    #[test]
    fn keyguardignore_rules_work_for_paths_that_do_not_exist() {
        let dir = tempdir().unwrap();
        let root = dir.path().join("repo");
        fs::create_dir_all(root.join("sub")).unwrap();
        fs::write(dir.path().join(".keyguardignore"), "/repo/above.txt\n").unwrap();
        fs::write(root.join(".keyguardignore"), "*.vec\n/gone/\n!keep.vec\n").unwrap();
        fs::write(root.join("sub/.keyguardignore"), "!b.vec\n").unwrap();

        let mut ignored = KeyguardIgnore::new(root);
        for (name, expected) in [
            ("above.txt", true),
            ("a.vec", true),
            ("keep.vec", false),
            ("sub/a.vec", true),
            ("sub/b.vec", false),
            ("gone/deep/keep.vec", true),
            ("sub/gone/a.txt", false),
            ("gone.txt", false),
        ] {
            assert_eq!(ignored.matches(Path::new(name)), expected, "{name}");
        }
    }
}
