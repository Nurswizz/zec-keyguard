//! A small server that stands in for the website.

use std::{
    io::{BufRead, BufReader, Read, Write},
    net::TcpListener,
    thread::{self, JoinHandle},
};

use serde_json::{Value, json};

pub const SEED: &str =
    "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
pub const ORDER: &str = "da6f442a-f10f-47cb-9739-9e2ab6c73ef5";

pub fn order(status: &str, report: Option<&str>) -> Value {
    json!({
        "id": ORDER, "status": status, "address": "u1shop", "amountZec": "0.001",
        "paymentUri": "zcash:u1shop?amount=0.001", "confirmations": 0, "requiredConfirmations": 3,
        "findings": [], "report": report, "demo": true,
    })
}

/// Answers one request per item, and returns the request lines and bodies.
pub fn serve(answers: Vec<(u16, Value)>) -> (String, JoinHandle<Vec<(String, String)>>) {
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
