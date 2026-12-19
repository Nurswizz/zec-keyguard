mod github;
mod mcp;
mod sarif;
mod shop;

use std::{
    io::{self, Write, stderr, stdout},
    path::PathBuf,
    process::ExitCode,
};

use anyhow::{Result, bail};
use clap::Parser;
use zec_keyguard::{
    BASELINE_FILE, Baseline, Finding, MAX_FILE_BYTES, Report, Repository, scan_history,
    scan_staged, scan_tree, short_commit,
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
    /// Scan only what the next commit would contain, for a git pre-commit hook
    #[arg(long, conflicts_with = "history")]
    staged: bool,
    /// Accept everything found now, so that later scans report only other keys
    ///
    /// Adds the findings to .keyguard-baseline in the scanned directory. Every scan of that directory
    /// reads the file, hides the keys listed there, wherever they are, and prints how many it hid.
    /// Accept only keys that are worthless, such as test keys. The file has a short hash of each key,
    /// not the key, but whoever has a key can check whether it is listed.
    #[arg(long)]
    write_baseline: bool,
    /// Also print the findings as GitHub Actions annotations
    #[arg(long, conflicts_with = "json")]
    github: bool,
    /// Print the findings as SARIF 2.1.0, for GitHub code scanning
    #[arg(long, conflicts_with_all = ["json", "github", "report"])]
    sarif: bool,
    /// Buy a report on how to fix the findings, paid in ZEC
    ///
    /// Sends the path, line, kind and severity of each finding to the site, shows a QR code and waits
    /// for the payment. The report goes to stdout and everything else to stderr, so it can be saved
    /// with "> report.md". Nothing uses the network except this option and --mcp.
    #[arg(long, conflicts_with_all = ["json", "github"])]
    report: bool,
    /// Serve AI coding agents over stdin and stdout (MCP)
    ///
    /// They can scan inside the given directory, order the report and read it. They cannot pay: the
    /// order comes with a payment link for a person.
    #[arg(long, conflicts_with_all = ["json", "history", "staged", "write_baseline", "github", "sarif", "report"])]
    mcp: bool,
    /// Website that sells the report
    #[arg(
        long,
        value_name = "URL",
        env = "KEYGUARD_SITE",
        default_value = "https://keyguard-production-c87baf31.up.railway.app",
        hide_env_values = true
    )]
    site: String,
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

    if cli.mcp {
        mcp::serve(&cli.path, &cli.site)?;
        return Ok(ExitCode::SUCCESS);
    }

    let mut baseline = Baseline::open(&cli.path)?;
    let mut report = if cli.staged {
        scan_staged(&Repository::open(&cli.path)?)?
    } else {
        let repository = cli
            .history
            .then(|| Repository::open(&cli.path))
            .transpose()?;
        let mut report = scan_tree(&cli.path)?;
        if let Some(repository) = &repository {
            scan_history(repository, &mut report);
        }
        report
    };

    if cli.write_baseline {
        baseline.accept(&report.findings)?;
    }
    let hidden = baseline.hide(&mut report);
    if hidden > 0 {
        let plural = if hidden == 1 { "" } else { "s" };
        eprintln!("{hidden} accepted finding{plural} hidden by {BASELINE_FILE}");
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
    } else if cli.sarif {
        writeln!(stdout(), "{}", sarif::log(&cli.path, &report)?)?;
    } else if cli.report {
        print_human(&mut stderr().lock(), &report, cli.history)?;
        if !report.findings.is_empty() {
            let bought = shop::buy_report(&cli.site, &report.findings)?;
            writeln!(stdout(), "{}", bought.trim_end())?;
        }
    } else {
        let mut out = stdout().lock();
        print_human(&mut out, &report, cli.history)?;
        if cli.github {
            github::print_annotations(&mut out, &cli.path, &report.findings)?;
        }
    }

    Ok(ExitCode::from(
        match (&report.findings[..], &report.errors[..]) {
            ([], []) => 0,
            ([], _) => 2,
            _ => 1,
        },
    ))
}

fn print_human(out: &mut impl Write, report: &Report, history: bool) -> io::Result<()> {
    for finding in &report.findings {
        let Finding {
            path,
            line,
            kind,
            severity,
            commit,
            ..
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
