//! Runs the installed git. Only plumbing commands are used: they ignore pagers, filters and diff drivers.

use std::{
    env,
    io::{self, BufRead, BufReader, Read, Write},
    path::{self, Path, PathBuf},
    process::{Child, ChildStdin, ChildStdout, Command, Stdio},
};

use anyhow::{Context, Error, Result, anyhow, bail, ensure};

use crate::tree::{MAX_FILE_BYTES, redact};

/// The repository is untrusted, so its config must not be able to start programs.
fn git(dir: &Path) -> Command {
    let mut git = Command::new("git");
    git.arg("-C")
        .arg(dir)
        .args(["--no-pager", "--no-optional-locks", "--no-replace-objects"])
        .args([
            "-c",
            "core.fsmonitor=false",
            "-c",
            "core.hooksPath=/dev/null",
        ])
        // A partial clone fetches missing objects with a command named in its config.
        .env("GIT_NO_LAZY_FETCH", "1")
        .env("GIT_ALLOW_PROTOCOL", "none")
        .env("LC_ALL", "C")
        .stdin(Stdio::null())
        .stderr(Stdio::null());
    // Set inside git hooks, where they would point away from the given path.
    for name in ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_PREFIX"] {
        git.env_remove(name);
    }
    git
}

fn start_error(error: io::Error) -> Error {
    match error.kind() {
        io::ErrorKind::NotFound => anyhow!("git was not found"),
        _ => Error::new(error).context("cannot start git"),
    }
}

fn output(command: &mut Command) -> Result<Vec<u8>> {
    let out = command
        .stderr(Stdio::piped())
        .output()
        .map_err(start_error)?;
    if !out.status.success() {
        let message = String::from_utf8_lossy(&out.stderr);
        let line = message.lines().next().unwrap_or("git failed");
        bail!(redact(line.trim_start_matches("fatal: ").to_owned()));
    }
    Ok(out.stdout)
}

/// Files in the index, relative to `dir`.
pub fn tracked_files(dir: &Path) -> Result<Vec<PathBuf>> {
    let list = output(git(dir).args(["ls-files", "-z"]))?;
    Ok(list
        .split(|&b| b == 0)
        .filter(|name| !name.is_empty())
        .map(to_path)
        .collect())
}

#[cfg(unix)]
pub fn to_path(name: &[u8]) -> PathBuf {
    use std::{ffi::OsStr, os::unix::ffi::OsStrExt};
    OsStr::from_bytes(name).into()
}

#[cfg(not(unix))]
pub fn to_path(name: &[u8]) -> PathBuf {
    String::from_utf8_lossy(name).into_owned().into()
}

/// A git repository, limited to the directory or file it was opened with.
pub struct Repository {
    pub(crate) dir: PathBuf,
    /// Set if a single file is scanned.
    pub(crate) file: Option<Vec<u8>>,
    prefix: Vec<u8>,
    pub(crate) shallow: bool,
}

/// Content that a commit introduced at a path. Merges count only if no parent has it.
pub struct Version {
    pub commit: String,
    pub blob: String,
    /// Relative to the opened directory.
    pub path: Vec<u8>,
}

impl Repository {
    pub fn open(path: &Path) -> Result<Self> {
        let meta = path.metadata().context("cannot open the given path")?;
        let (dir, file) = match (path.parent(), path.file_name()) {
            (Some(dir), Some(name)) if !meta.is_dir() => {
                (dir, Some(name.as_encoded_bytes().to_vec()))
            }
            _ => (path, None),
        };
        let answer =
            output(git(dir).args(["rev-parse", "--is-shallow-repository", "--show-prefix"]))
                .context("cannot read the git repository")?;
        let (shallow, prefix) = answer
            .strip_suffix(b"\n")
            .and_then(|answer| answer.split_at_checked(answer.iter().position(|&b| b == b'\n')?))
            .context("unexpected answer from git rev-parse")?;
        Ok(Self {
            dir: dir.to_owned(),
            file,
            prefix: prefix[1..].to_vec(),
            shallow: shallow == b"true",
        })
    }

    /// Visits every version reachable from any ref, parents before children.
    pub(crate) fn versions(&self, mut visit: impl FnMut(Version) -> Result<()>) -> Result<()> {
        let mut commits = git(&self.dir)
            .args(["rev-list", "--all", "--date-order", "--reverse"])
            .stdout(Stdio::piped())
            .spawn()
            .map_err(start_error)?;
        let mut changes = git(&self.dir)
            .args(["diff-tree", "--stdin", "--root", "-r", "-c", "-z"])
            .args(["--raw", "--no-abbrev", "--no-renames"])
            .stdin(commits.stdout.take().context("no output from git")?)
            .stdout(Stdio::piped())
            .spawn()
            .map_err(start_error)?;

        let mut out = BufReader::new(changes.stdout.take().context("no output from git")?);
        let mut commit = String::new();
        while let Some(token) = next_token(&mut out)? {
            let token = String::from_utf8(token)?;
            if !token.starts_with(':') {
                commit = token;
                continue;
            }
            let path = next_token(&mut out)?.context("git diff-tree stopped early")?;
            let (Some(blob), Some(path)) = (added_blob(&token), self.relative(&path)) else {
                continue;
            };
            visit(Version {
                commit: commit.clone(),
                blob: blob.to_owned(),
                path: path.to_owned(),
            })?;
        }
        ensure!(
            changes.wait()?.success() && commits.wait()?.success(),
            "git stopped early, try git fsck"
        );
        Ok(())
    }

    /// The id and path of each file that the next commit adds or changes.
    pub(crate) fn staged(&self) -> Result<Vec<(String, Vec<u8>)>> {
        let head = output(git(&self.dir).args(["rev-parse", "-q", "--verify", "HEAD"]))
            // Before the first commit everything is compared with the empty tree.
            .or_else(|_| output(git(&self.dir).args(["hash-object", "-t", "tree", "--stdin"])))?;
        let mut diff = git(&self.dir);
        // "git commit -a" stages into a temporary index and names it only here.
        if let Some(index) = env::var_os("GIT_INDEX_FILE") {
            diff.env("GIT_INDEX_FILE", path::absolute(index)?);
        }
        let list = output(
            diff.args(["diff-index", "--cached", "--raw", "-z"])
                .args(["--no-abbrev", "--no-renames"])
                .arg(String::from_utf8(head)?.trim())
                .arg("--"),
        )?;

        let mut list = &list[..];
        let mut files = Vec::new();
        while let Some(entry) = next_token(&mut list)? {
            let path = next_token(&mut list)?.context("git diff-index stopped early")?;
            let entry = String::from_utf8(entry)?;
            if let (Some(blob), Some(path)) = (added_blob(&entry), self.relative(&path)) {
                files.push((blob.to_owned(), path.to_owned()));
            }
        }
        Ok(files)
    }

    fn relative<'a>(&self, path: &'a [u8]) -> Option<&'a [u8]> {
        let path = path.strip_prefix(&self.prefix[..])?;
        self.file
            .as_ref()
            .is_none_or(|file| file == path)
            .then_some(path)
    }
}

fn next_token(out: &mut impl BufRead) -> Result<Option<Vec<u8>>> {
    let mut token = Vec::new();
    out.read_until(0, &mut token)?;
    Ok((token.pop() == Some(0)).then_some(token))
}

/// Reads ":<old mode> <new mode> <old id> <new id> <status>". A merge has one old mode and id per parent.
fn added_blob(entry: &str) -> Option<&str> {
    const DELETED: &str = "000000";
    const SUBMODULE: &str = "160000";
    let fields: Vec<&str> = entry.split(' ').collect();
    let mode = fields.get((fields.len() / 2).checked_sub(1)?)?;
    let blob = fields.get(fields.len().checked_sub(2)?)?;
    (![DELETED, SUBMODULE].contains(mode)).then_some(blob)
}

pub enum Blob {
    Content(Vec<u8>),
    /// The first [`MAX_FILE_BYTES`].
    TooLarge(Vec<u8>),
    Missing,
}

/// Reads blobs one by one from a single git process.
pub struct Blobs {
    ids: ChildStdin,
    contents: BufReader<ChildStdout>,
    process: Child,
}

/// Without this, a server that scans many times would leave a dead process for each scan.
impl Drop for Blobs {
    fn drop(&mut self) {
        let _ = self.process.kill();
        let _ = self.process.wait();
    }
}

impl Blobs {
    pub fn open(repo: &Repository) -> Result<Self> {
        let mut process = git(&repo.dir)
            .args(["cat-file", "--batch"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .map_err(start_error)?;
        Ok(Self {
            ids: process.stdin.take().context("no input to git")?,
            contents: BufReader::new(process.stdout.take().context("no output from git")?),
            process,
        })
    }

    pub fn read(&mut self, id: &str) -> Result<Blob> {
        self.ids.write_all(format!("{id}\n").as_bytes())?;
        let mut header = String::new();
        self.contents.read_line(&mut header)?;
        if header.ends_with(" missing\n") {
            return Ok(Blob::Missing);
        }
        let size: u64 = header
            .trim_end()
            .rsplit(' ')
            .next()
            .and_then(|size| size.parse().ok())
            .context("git cat-file stopped early, try git fsck")?;

        let mut bytes = Vec::new();
        let start = size.min(MAX_FILE_BYTES);
        (&mut self.contents).take(start).read_to_end(&mut bytes)?;
        // The content is followed by a newline.
        let rest = size - start + 1;
        io::copy(&mut (&mut self.contents).take(rest), &mut io::sink())?;
        Ok(if size > MAX_FILE_BYTES {
            Blob::TooLarge(bytes)
        } else {
            Blob::Content(bytes)
        })
    }
}
