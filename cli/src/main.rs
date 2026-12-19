use std::{
    io::{Write, stdout},
    path::PathBuf,
    process::ExitCode,
};

use anyhow::{Result, bail};
use clap::Parser;
use zec_keyguard::{Finding, MAX_FILE_BYTES, Report, scan_tree};

/// Finds leaked Zcash keys and seed phrases. The secrets themselves are never printed.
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

    let report = scan_tree(&cli.path)?;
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
        print_human(&report)?;
    }

    Ok(ExitCode::from(
        match (&report.findings[..], &report.errors[..]) {
            ([], []) => 0,
            ([], _) => 2,
            _ => 1,
        },
    ))
}

fn print_human(report: &Report) -> Result<()> {
    let mut out = stdout().lock();
    for finding in &report.findings {
        let Finding {
            path,
            line,
            kind,
            severity,
        } = finding;
        writeln!(out, "{}:{line}: {severity} {kind}", path.escape_debug())?;
    }
    let plural = |n: usize| if n == 1 { "" } else { "s" };
    let (leaks, files) = (report.findings.len(), report.scanned);
    writeln!(
        out,
        "{leaks} leak{} found, {files} file{} scanned",
        plural(leaks),
        plural(files)
    )?;
    Ok(())
}
