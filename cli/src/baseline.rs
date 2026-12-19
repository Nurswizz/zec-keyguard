use std::{
    collections::HashSet,
    fs,
    io::ErrorKind,
    path::{Path, PathBuf},
};

use anyhow::{Context, Result, ensure};

use crate::{Finding, Report, tree::read_start};

/// Lists the accepted keys. It is looked up in the scanned directory.
pub const BASELINE_FILE: &str = ".keyguard-baseline";
const HEADER: &str = "# keyguard baseline v1: hash of an accepted key, its kind, where it was";

/// Findings that a project accepted, such as old test keys.
pub struct Baseline {
    file: PathBuf,
    text: String,
    accepted: HashSet<u64>,
}

impl Baseline {
    /// Without the file nothing is accepted. A file that cannot be read in full is an error.
    pub fn open(scanned: &Path) -> Result<Self> {
        let dir = if scanned.is_dir() {
            scanned
        } else {
            scanned.parent().unwrap_or(scanned)
        };
        let mut baseline = Self {
            file: dir.join(BASELINE_FILE),
            text: HEADER.to_owned(),
            accepted: HashSet::new(),
        };
        match fs::symlink_metadata(&baseline.file) {
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            Err(error) => return Err(error).context(format!("cannot read {BASELINE_FILE}")),
            Ok(meta) => {
                // A link in a repository from someone else could point to any file.
                ensure!(meta.is_file(), "{BASELINE_FILE} is not a regular file");
                baseline.read()?;
            }
        }
        Ok(baseline)
    }

    fn read(&mut self) -> Result<()> {
        let (bytes, whole) =
            read_start(&self.file).with_context(|| format!("cannot read {BASELINE_FILE}"))?;
        ensure!(whole, "{BASELINE_FILE} is too large");
        // Errors name the line but do not show it, it may be anything.
        let text = String::from_utf8(bytes)
            .ok()
            .with_context(|| format!("{BASELINE_FILE} is not text"))?;
        let mut lines = text.lines();
        ensure!(
            lines.next() == Some(HEADER),
            "{BASELINE_FILE} does not start with the line that keyguard writes"
        );
        for (line, number) in lines.zip(2..) {
            let id = parse_id(line)
                .with_context(|| format!("line {number} of {BASELINE_FILE} is malformed"))?;
            self.accepted.insert(id);
        }
        self.text = text.trim_end().to_owned();
        Ok(())
    }

    /// Adds the findings to the file. What was accepted before stays.
    pub fn accept(&mut self, findings: &[Finding]) -> Result<()> {
        for finding in findings {
            if self.accepted.insert(finding.id) {
                self.text += &format!(
                    "\n{:016x} {} {}",
                    finding.id,
                    finding.kind,
                    finding.path.escape_debug()
                );
            }
        }
        fs::write(&self.file, format!("{}\n", self.text))
            .with_context(|| format!("cannot write {BASELINE_FILE}"))
    }

    /// Removes the accepted findings and returns how many there were.
    pub fn hide(&self, report: &mut Report) -> usize {
        let all = report.findings.len();
        report
            .findings
            .retain(|finding| !self.accepted.contains(&finding.id));
        all - report.findings.len()
    }
}

fn parse_id(line: &str) -> Option<u64> {
    let id = line.split(' ').next()?;
    let is_hash = id.len() == 16 && id.bytes().all(|b| b.is_ascii_hexdigit());
    is_hash.then(|| u64::from_str_radix(id, 16).ok())?
}
