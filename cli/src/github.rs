use std::{
    env,
    io::{self, Write},
    path::{self, MAIN_SEPARATOR_STR, Path},
};

use zec_keyguard::{Finding, short_commit};

/// Prints workflow commands, which GitHub shows next to the lines of a pull request.
pub fn print_annotations(
    out: &mut impl Write,
    scanned: &Path,
    findings: &[Finding],
) -> io::Result<()> {
    let dir = if scanned.is_file() {
        scanned.parent().unwrap_or(scanned)
    } else {
        scanned
    };
    // Annotations need paths from the repository root, where workflow steps start.
    let dir = path::absolute(dir)?;
    let dir = dir.strip_prefix(env::current_dir()?).unwrap_or(&dir);

    for Finding {
        path,
        line,
        kind,
        severity,
        commit,
    } in findings
    {
        let file = dir.join(path).display().to_string();
        let file = file.replace(MAIN_SEPARATOR_STR, "/");
        match commit {
            None => writeln!(
                out,
                "::error file={},line={line},title=zec-keyguard::{severity} {kind}. Treat it as leaked: replace it, deleting the line is not enough.",
                escape(&file)
            )?,
            // The line may not exist any more, so the text says where it was.
            Some(commit) => writeln!(
                out,
                "::error title=zec-keyguard::{severity} {kind} in the git history: {}:{line}, commit {}",
                escape(&file),
                short_commit(commit)
            )?,
        }
    }
    Ok(())
}

fn escape(text: &str) -> String {
    [
        ("%", "%25"),
        ("\r", "%0D"),
        ("\n", "%0A"),
        (":", "%3A"),
        (",", "%2C"),
    ]
    .iter()
    .fold(text.to_owned(), |text, (from, to)| text.replace(from, to))
}
