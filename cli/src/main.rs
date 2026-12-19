use std::{
    io::{Write, stdout},
    path::PathBuf,
    process::ExitCode,
};

use anyhow::{Result, bail};
use clap::Parser;
use zec_keyguard::{
    Finding, MAX_FILE_BYTES, Report, Repository, scan_history, scan_tree, short_commit,
};

/// Finds leaked Zcash keys and seed phrases. The secrets themselves are never printed.
///
/// Files matched by .gitignore are skipped unless git tracks them. Use .keyguardignore to skip more.
///
/// Exit codes: 0 clean, 1 leaks found, 2 error.
#[derive(Parser)]
#[command(version)]
struct Cli {
    /// Directory or file to scan
    #[arg(default_value = ".")]
    path: PathBuf,
    /// Print the findings as JSON
    #[arg(long)]
    json: bool,
    /// Also scan every old file version reachable from a git branch, tag or stash
    ///
    /// Finds keys that were deleted from the files but are still in a commit. Such findings have an
    /// extra `commit`: the earliest commit that has the key at that path. The line is the line in
    /// that version of the file. A key that is also in the files now is reported only there. The
    /// current .keyguardignore files apply to old versions too.
    #[arg(long)]
    history: bool,
}

fn main() -> ExitCode {
    run().unwrap_or_else(|error| {
        eprintln!("error: {error:#}");
        ExitCode::from(2)
    })
}

fn run() -> Result<ExitCode> {
    let cli = match Cli::try_parse() {
        Ok(cli) => cli,
        // clap would echo the argument, which may be a secret.
        Err(error) if error.use_stderr() => bail!("invalid arguments, see keyguard --help"),
        Err(help) => help.exit(),
    };

    let repository = cli
        .history
        .then(|| Repository::open(&cli.path))
        .transpose()?;
    let mut report = scan_tree(&cli.path)?;
    if let Some(repository) = &repository {
        scan_history(repository, &mut report);
    }

    for warning in &report.warnings {
        eprintln!("warning: {}", warning.escape_debug());
    }
    for path in &report.skipped {
        eprintln!(
            "skipped, over {} MiB: {}",
            MAX_FILE_BYTES >> 20,
            path.escape_debug()
        );
    }
    for error in &report.errors {
        eprintln!("error: {}", error.escape_debug());
    }
    if cli.json {
        writeln!(stdout(), "{}", serde_json::to_string(&report.findings)?)?;
    } else {
        print_human(&report, cli.history)?;
    }

    Ok(ExitCode::from(
        match (&report.findings[..], &report.errors[..]) {
            ([], []) => 0,
            ([], _) => 2,
            _ => 1,
        },
    ))
}

fn print_human(report: &Report, history: bool) -> Result<()> {
    let mut out = stdout().lock();
    for finding in &report.findings {
        let Finding {
            path,
            line,
            kind,
            severity,
            commit,
        } = finding;
        write!(out, "{}:{line}: {severity} {kind}", path.escape_debug())?;
        if let Some(commit) = commit {
            write!(out, " (commit {})", short_commit(commit))?;
        }
        writeln!(out)?;
    }
    let plural = |n: usize| if n == 1 { "" } else { "s" };
    let (leaks, files) = (report.findings.len(), report.scanned);
    let versions = if history {
        let n = report.versions;
        format!(" and {n} version{} in git history", plural(n))
    } else {
        String::new()
    };
    writeln!(
        out,
        "{leaks} leak{} found, {files} file{}{versions} scanned",
        plural(leaks),
        plural(files)
    )?;
    Ok(())
}
