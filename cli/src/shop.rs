//! Buys the paid report from the website. This is the only code that uses the network.

use std::{
    io::{ErrorKind, Write},
    process::{Command, Stdio},
    thread::sleep,
    time::Duration,
};

use anyhow::{Context, Result, anyhow, bail, ensure};
use qrcode::{QrCode, render::unicode::Dense1x2};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use zec_keyguard::Finding;

const POLL: Duration = Duration::from_secs(3);
/// About a minute without an answer, so a short outage does not lose a paid order.
const MAX_FAILURES: u32 = 20;

/// The part of `Order` in web/src/lib/contract.ts that is needed here.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Order {
    pub id: String,
    pub status: Status,
    pub address: String,
    pub amount_zec: String,
    pub received_zec: Option<String>,
    pub payment_uri: String,
    pub confirmations: u32,
    pub required_confirmations: u32,
    pub report: Option<String>,
    pub demo: bool,
}

#[derive(Clone, Copy, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    AwaitingPayment,
    Confirming,
    Generating,
    Ready,
    Failed,
}

/// The website that sells the report.
pub struct Site(String);

impl Site {
    pub fn new(address: &str) -> Result<Self> {
        let address = address.trim_end_matches('/');
        ensure!(
            is_private(address),
            "the site address must start with https://, or with http:// for this computer"
        );
        Ok(Self(address.to_owned()))
    }

    /// Takes findings made by [`sent_fields`].
    pub fn order(&self, findings: &[Value]) -> Result<Order> {
        request(
            &format!("{}/api/orders", self.0),
            Some(&json!({ "findings": findings }).to_string()),
        )
    }

    pub fn find_order(&self, id: &str) -> Result<Order> {
        ensure!(is_order_id(id), "this is not an order id");
        request(&format!("{}/api/orders/{id}", self.0), None)
    }

    pub fn order_page(&self, id: &str) -> String {
        format!("{}/order/{id}", self.0)
    }
}

/// The same four fields as on the website.
pub fn sent_fields(finding: &Finding) -> Value {
    json!({"path": finding.path, "line": finding.line, "kind": finding.kind, "severity": finding.severity})
}

/// The site makes UUIDs. Every secret is longer, so none can be sent as an id by mistake.
fn is_order_id(id: &str) -> bool {
    (1..=36).contains(&id.len()) && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

/// Orders a report, shows how to pay for it and waits. Progress goes to stderr.
pub fn buy_report(site: &str, findings: &[Finding]) -> Result<String> {
    let site = Site::new(site)?;
    let findings: Vec<_> = findings.iter().map(sent_fields).collect();
    eprintln!(
        "\nSending the path, line, kind and severity of each finding to {}",
        site.0
    );
    let mut order = site.order(&findings)?;
    let page = site.order_page(&order.id);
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
                return order.report.context("the report is empty");
            }
            Status::Failed => bail!("the report could not be written, see {page}"),
            _ => {}
        }
        sleep(POLL);
        match site.find_order(&order.id) {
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
    let (uri, amount) = (&order.payment_uri, &order.amount_zec);
    let code = QrCode::new(uri)
        .context("cannot draw the QR code")?
        .render::<Dense1x2>()
        // Terminals are usually dark, and a scanner needs dark modules on a light ground.
        .dark_color(Dense1x2::Light)
        .light_color(Dense1x2::Dark)
        .build();
    if let Some(received) = &order.received_zec {
        eprintln!("Received {received} of {amount} ZEC. Please send the rest:");
    }
    eprintln!(
        "\n{code}\n\nPay {amount} ZEC to {}\n{uri}\n\nWaiting for the payment",
        order.address
    );
    Ok(())
}

/// The site's text must not be able to control the terminal.
fn checked(mut order: Order) -> Result<Order> {
    ensure!(is_order_id(&order.id), "unexpected answer from the site");
    for text in [
        &mut order.address,
        &mut order.amount_zec,
        &mut order.payment_uri,
    ]
    .into_iter()
    .chain(&mut order.received_zec)
    .chain(&mut order.report)
    {
        *text = printable(text);
    }
    Ok(order)
}

fn printable(text: &str) -> String {
    text.chars()
        .filter(|&c| !c.is_control() || c == '\n' || c == '\t')
        .collect()
}

/// Uses the installed curl, which brings TLS and the certificates of the system.
fn request(url: &str, body: Option<&str>) -> Result<Order> {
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
            ErrorKind::NotFound => anyhow!("curl was not found, it is needed for the report"),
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
        let error = serde_json::from_str::<Value>(answer).ok();
        let reason = error.as_ref().and_then(|e| e["error"].as_str());
        bail!(
            "the site answered {status}: {}",
            printable(reason.unwrap_or("no reason given"))
        );
    }
    checked(serde_json::from_str(answer).context("unexpected answer from the site")?)
}
