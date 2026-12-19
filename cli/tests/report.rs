//! Buys a report from a small server that stands in for the website.

use std::{
    fs,
    io::{BufRead, BufReader, Read, Write},
    net::TcpListener,
    thread::{self, JoinHandle},
};

use assert_cmd::Command;
use serde_json::{Value, json};
use tempfile::tempdir;

const SEED: &str =
    "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const ORDER: &str = "da6f442a-f10f-47cb-9739-9e2ab6c73ef5";

fn order(status: &str, report: Option<&str>) -> Value {
    json!({
        "id": ORDER, "status": status, "address": "u1shop", "amountZec": "0.001",
        "paymentUri": "zcash:u1shop?amount=0.001", "confirmations": 0, "requiredConfirmations": 3,
        "findings": [], "report": report, "demo": true,
    })
}

/// Answers one request per item, and returns the request lines and bodies.
fn serve(answers: Vec<(u16, Value)>) -> (String, JoinHandle<Vec<(String, String)>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let site = format!("http://{}", listener.local_addr().unwrap());
    let server = thread::spawn(move || {
        answers
            .into_iter()
            .map(|(status, answer)| {
                let mut stream = BufReader::new(listener.accept().unwrap().0);
                let (mut request, mut length) = (String::new(), 0);
                stream.read_line(&mut request).unwrap();
                loop {
                    let mut header = String::new();
                    stream.read_line(&mut header).unwrap();
                    if header.trim().is_empty() {
                        break;
                    }
                    if let Some(value) = header.to_lowercase().strip_prefix("content-length:") {
                        length = value.trim().parse().unwrap();
                    }
                }
                let mut body = vec![0; length];
                stream.read_exact(&mut body).unwrap();
                let answer = answer.to_string();
                write!(
                    stream.get_mut(),
                    "HTTP/1.1 {status} X\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{answer}",
                    answer.len()
                )
                .unwrap();
                (request.trim().to_owned(), String::from_utf8(body).unwrap())
            })
            .collect()
    });
    (site, server)
}

fn buy(site: &str) -> (i32, String, String) {
    let dir = tempdir().unwrap();
    fs::write(dir.path().join("app.env"), SEED).unwrap();
    let out = Command::cargo_bin("keyguard")
        .unwrap()
        .arg(dir.path())
        .args(["--report", "--site", site])
        .output()
        .unwrap();
    (
        out.status.code().unwrap(),
        String::from_utf8(out.stdout).unwrap(),
        String::from_utf8(out.stderr).unwrap(),
    )
}

#[test]
fn a_report_is_bought_from_the_terminal() {
    let (site, server) = serve(vec![
        (201, order("awaiting_payment", None)),
        (200, order("ready", Some("# Fix\n\u{1b}[2Jmove the funds"))),
    ]);
    let (code, stdout, stderr) = buy(&site);
    let requests = server.join().unwrap();

    assert_eq!(code, 1, "{stderr}");
    // Only the report, without terminal control codes.
    assert_eq!(stdout, "# Fix\n[2Jmove the funds\n");
    for part in [
        "0.001 ZEC",
        "u1shop",
        "app.env:1",
        "demo",
        &format!("{site}/order/{ORDER}"),
    ] {
        assert!(stderr.contains(part), "{part}: {stderr}");
    }
    assert!(requests[0].0.starts_with("POST /api/orders "));
    assert_eq!(
        serde_json::from_str::<Value>(&requests[0].1).unwrap(),
        json!({"findings": [{"path": "app.env", "line": 1, "kind": "seed_phrase", "severity": "critical"}]})
    );
    assert!(
        requests[1]
            .0
            .starts_with(&format!("GET /api/orders/{ORDER} "))
    );
}

#[test]
fn a_refused_order_and_a_failed_report_exit_two() {
    let (site, _server) = serve(vec![(429, json!({"error": "Too many orders."}))]);
    let (code, _, stderr) = buy(&site);
    assert_eq!(code, 2);
    assert!(stderr.contains("Too many orders."), "{stderr}");

    let (site, _server) = serve(vec![(201, order("failed", None))]);
    assert_eq!(buy(&site).0, 2);
}

#[test]
fn findings_are_not_sent_over_plain_http_to_another_computer() {
    for site in [
        "http://example.com",
        "http://localhost.example.com",
        "ftp://localhost",
    ] {
        let (code, _, stderr) = buy(site);
        assert_eq!(code, 2);
        assert!(stderr.contains("https"), "{stderr}");
    }
}

#[test]
fn a_clean_project_orders_nothing() {
    let dir = tempdir().unwrap();
    Command::cargo_bin("keyguard")
        .unwrap()
        .arg(dir.path())
        .arg("--report")
        .assert()
        .code(0);
}
