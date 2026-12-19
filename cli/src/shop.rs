//! Buys the paid report from the website. This is the only code that uses the network.

use std::{
    io::{ErrorKind, Write},
    process::{Command, Stdio},
    thread::sleep,
    time::Duration,
};

use anyhow::{Context, Result, anyhow, bail, ensure};
use qrcode::{QrCode, render::unicode::Dense1x2};
use serde::{Deserialize, de::DeserializeOwned};
use serde_json::json;
use zec_keyguard::Finding;

const POLL: Duration = Duration::from_secs(3);
/// About a minute without an answer, so a short outage does not lose a paid order.
const MAX_FAILURES: u32 = 20;

/// The part of `Order` in web/src/lib/contract.ts that is needed here.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Order {
    id: String,
    status: Status,
    address: String,
    amount_zec: String,
    received_zec: Option<String>,
    payment_uri: String,
    confirmations: u32,
    required_confirmations: u32,
    report: Option<String>,
    demo: bool,
}

#[derive(Clone, Copy, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
enum Status {
    AwaitingPayment,
    Confirming,
    Generating,
    Ready,
    Failed,
}

/// Orders a report, shows how to pay for it and waits. Progress goes to stderr.
pub fn buy_report(site: &str, findings: &[Finding]) -> Result<String> {
    let site = site.trim_end_matches('/');
    ensure!(
        is_private(site),
        "the site address must start with https://, or with http:// for this computer"
    );
    // The same four fields as on the website.
    let findings: Vec<_> = findings
        .iter()
        .map(|f| json!({"path": f.path, "line": f.line, "kind": f.kind, "severity": f.severity}))
        .collect();
    eprintln!("\nSending the path, line, kind and severity of each finding to {site}");
    let mut order: Order = request(
        &format!("{site}/api/orders"),
        Some(&json!({ "findings": findings }).to_string()),
    )?;
    ensure!(
        order
            .id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-'),
        "unexpected answer from the site"
    );
    let page = format!("{site}/order/{}", order.id);
    eprintln!("Order page, in case you stop waiting here: {page}");
    if order.demo {
        eprintln!("This site runs in demo mode: the payment and the report are simulated.");
    }

    let (mut shown_uri, mut shown_step) = (String::new(), None);
    let mut failures = 0;
    loop {
        match order.status {
            Status::AwaitingPayment if order.payment_uri != shown_uri => {
                show_payment(&order)?;
                shown_uri.clone_from(&order.payment_uri);
            }
            Status::Confirming if shown_step != Some(order.confirmations) => {
                eprintln!(
                    "Payment seen, {} of {} confirmations",
                    order.confirmations, order.required_confirmations
                );
                shown_step = Some(order.confirmations);
            }
            Status::Generating if shown_step != Some(u32::MAX) => {
                eprintln!("Paid. The report is being written");
                shown_step = Some(u32::MAX);
            }
            Status::Ready => {
                return Ok(printable(&order.report.context("the report is empty")?));
            }
            Status::Failed => bail!("the report could not be written, see {page}"),
            _ => {}
        }
        sleep(POLL);
        match request(&format!("{site}/api/orders/{}", order.id), None) {
            Ok(next) => (order, failures) = (next, 0),
            Err(error) => {
                failures += 1;
                if failures == MAX_FAILURES {
                    return Err(error.context(format!("the order is still open at {page}")));
                }
            }
        }
    }
}

/// Findings show where keys are, and the answer says where to send money, so nobody may read or change them.
fn is_private(site: &str) -> bool {
    let local = site.strip_prefix("http://").is_some_and(|rest| {
        let host = rest.split(['/', '?', '#']).next().unwrap_or(rest);
        let name = host.rsplit_once(':').map_or(host, |(name, _)| name);
        ["localhost", "127.0.0.1", "[::1]"].contains(&name)
    });
    local || site.starts_with("https://")
}

fn show_payment(order: &Order) -> Result<()> {
    let uri = printable(&order.payment_uri);
    let code = QrCode::new(&uri)
        .context("cannot draw the QR code")?
        .render::<Dense1x2>()
        // Terminals are usually dark, and a scanner needs dark modules on a light ground.
        .dark_color(Dense1x2::Light)
        .light_color(Dense1x2::Dark)
        .build();
    let amount = printable(&order.amount_zec);
    if let Some(received) = &order.received_zec {
        eprintln!(
            "Received {} of {amount} ZEC. Please send the rest:",
            printable(received)
        );
    }
    eprintln!(
        "\n{code}\n\nPay {amount} ZEC to {}\n{uri}\n\nWaiting for the payment",
        printable(&order.address)
    );
    Ok(())
}

/// The site's text must not be able to control the terminal.
fn printable(text: &str) -> String {
    text.chars()
        .filter(|&c| !c.is_control() || c == '\n' || c == '\t')
        .collect()
}

/// Uses the installed curl, which brings TLS and the certificates of the system.
fn request<T: DeserializeOwned>(url: &str, body: Option<&str>) -> Result<T> {
    let mut curl = Command::new("curl");
    // -q comes first: it keeps ~/.curlrc out.
    curl.args([
        "-q",
        "--silent",
        "--max-time",
        "30",
        "--max-filesize",
        "1000000",
    ])
    .args(["--proto", "=http,https", "--globoff"])
    .args(["--write-out", "\n%{http_code}", "--url", url]);
    if body.is_some() {
        curl.args(["--header", "Content-Type: application/json"])
            .args(["--data-binary", "@-"]);
    }
    let mut process = curl
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|error| match error.kind() {
            ErrorKind::NotFound => anyhow!("curl was not found, it is needed for --report"),
            _ => anyhow!(error).context("cannot start curl"),
        })?;
    process
        .stdin
        .take()
        .context("no input to curl")?
        .write_all(body.unwrap_or_default().as_bytes())?;
    let out = process.wait_with_output()?;
    ensure!(out.status.success(), "the site did not answer");

    let answer = String::from_utf8(out.stdout).context("unexpected answer from the site")?;
    let (answer, status) = answer.rsplit_once('\n').unwrap_or_default();
    if !status.starts_with('2') {
        let error = serde_json::from_str::<serde_json::Value>(answer).ok();
        let reason = error.as_ref().and_then(|e| e["error"].as_str());
        bail!(
            "the site answered {status}: {}",
            printable(reason.unwrap_or("no reason given"))
        );
    }
    serde_json::from_str(answer).context("unexpected answer from the site")
}
