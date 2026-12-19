# zec-keyguard

Finds leaked Zcash keys and seed phrases in source code, and sells an AI report on how to fix each leak, paid in ZEC.

Zcash Build Weekend 2026. Category: Developer Tools & Infrastructure. Challenge: Open for Business (Overpay).

![The keyguard check stops a pull request and marks the line with a seed phrase](docs/screenshots/pull-request.png)

**Try it in a minute** on Linux, in bash, with a public test phrase. For Windows and macOS see [Installation](#4-installation).

```bash
curl -fL -o keyguard https://github.com/Nurswizz/zec-keyguard/releases/latest/download/keyguard-x86_64-unknown-linux-musl
chmod +x keyguard
mkdir leak && echo "seed = \"$(printf 'abandon %.0s' {1..11})about\"" > leak/app.py
./keyguard leak        # app.py:1: critical seed_phrase
```

**Buy a real report** for 0.001 ZEC on [our live site](https://keyguard-production-c87baf31.up.railway.app), or with `./keyguard --report leak`.

**Try the paid report without real money:** clone the repository, run `docker compose up`, open http://localhost:3100, press **Load sample**, then **Buy the report with ZEC**. In demo mode the payment arrives by itself.

## 1. Team

| Name | Role |
|---|---|
| Nursultan Tumenbay | Product lead, AI-assisted development |
| Kuandyk Koshanov | Payments and setup testing |
| Alexandr Churilov | Scanner testing |
| Ruslan Kadirov | Community and submission |

## 2. Project Description

**What problem does it solve?** Developers commit seed phrases, private keys and viewing keys by mistake. A leaked spending key loses the funds; a leaked viewing key exposes payments for good, because it cannot be revoked. The default rules of the popular scanner gitleaks have no Zcash patterns.

**Who is it for?** Anyone who writes Zcash wallets, apps, bots or scripts.

**How does it work?**

1. `keyguard` scans a folder on your machine. A candidate counts only if it decodes with a valid checksum, so a random string that looks like a key is not reported. It also looks inside base64 and hex, joins a key split into several strings, and recognises whole wallet files of zcashd and Zingo, and viewing keys inside SQLite databases.
2. It prints the file, line, kind and severity. It never prints the key.
3. On the website you paste that result, pay in ZEC and get a report: what each leak exposes, what to do first, how to clean git history and how to prevent a repeat.

The scanner is free and works offline. It can run before every commit, so a key never gets into git, and as a GitHub Action that marks the line in the pull request.

You can also buy the report without leaving the terminal: `keyguard --report` shows the QR code, waits for the payment and prints the report.

**It pays for its own AI.** With `AUTO_TOPUP=true` the site sends part of the ZEC it earns to its Overpay account when credits run low, within a daily cap and above a reserve that always stays in the wallet. The home page shows what was earned and spent. This is off by default.

**What it looks like**

| The website | Findings |
|---|---|
| ![Home page: only four fields ever leave your machine](docs/screenshots/site.png) | ![Findings grouped by what a leaked key can do](docs/screenshots/findings.png) |

![A finished order in demo mode with the report](docs/screenshots/demo-report.png)

The findings and the report are from demo mode, with sample data.

## 3. Zcash Integration

**How does it use Zcash?** It recognises Zcash secrets, and the report is paid for with shielded ZEC. Each order gets its own shielded address, the page shows a ZIP-321 payment link and QR code, and the report starts after 3 confirmations.

**Network:** mainnet. Demo mode uses no network and moves no money.

**Tools and protocols**

| What | Used for |
|---|---|
| `zcash_address` | Decoding unified viewing keys (ZIP-316) |
| `bech32`, `bs58`, `bip39` | Sapling keys, transparent private keys, seed phrases |
| [zecd](https://zecd.org) | Wallet server: an address per order, incoming payments |
| ZIP-321 | Payment requests |
| [Overpay](https://overpay.com) | AI inference for the report |

**What stays private?** Your code and your keys never leave your machine. The scanner uses the network only with `--report`, or when an AI agent orders or checks a report through `--mcp`. It then sends the same four fields as the website. The payment is shielded.

**Who can access what?** Our server stores the path, line, kind and severity of each finding, and the AI model receives the same four fields. File paths can be revealing, so check them before ordering. Anyone who has the order link can open that report.

| Protection | Comes from |
|---|---|
| Sender, amount and address hidden on chain | Zcash |
| Keys not uploaded | Scanning works offline, and an order has only four fields |
| Order stays private | An unguessable link; you trust our server |

The [threat model](docs/THREAT_MODEL.md) says what is protected, what is not, and which test proves it.

## 4. Installation

**Fastest, with Docker.** Nothing else to install:

```bash
git clone https://github.com/Nurswizz/zec-keyguard
cd zec-keyguard
docker compose up                # website in demo mode on http://localhost:3100

SCAN_PATH=/path/to/project docker compose run --rm keyguard --history .
```

The scanner container has no network access and mounts your project read-only. Use `PORT=3200 docker compose up` if 3100 is taken.

**Scanner, ready to run:** download the file for your system from the [latest release](https://github.com/Nurswizz/zec-keyguard/releases/latest). On Linux:

```bash
curl -fL -o keyguard https://github.com/Nurswizz/zec-keyguard/releases/latest/download/keyguard-x86_64-unknown-linux-musl
chmod +x keyguard
./keyguard /path/to/project
```

**From source:** Rust 1.91 or newer for the scanner, Node.js 22 for the website.

```bash
git clone https://github.com/Nurswizz/zec-keyguard
cd zec-keyguard
cargo build --manifest-path cli/Cargo.toml
cd web && npm install
```

## 5. Running the Project

**Scanner**

```bash
cargo run --manifest-path cli/Cargo.toml -- /path/to/project          # for people
cargo run --manifest-path cli/Cargo.toml -- /path/to/project --json   # for the website
```

Add `--history` to also search every past version in git: a key deleted from the code is still in the old commits.

**Before every commit.** With `keyguard` in your `PATH`, run this in your repository. A commit with a key is then refused:

```bash
printf '#!/bin/sh\nexec keyguard --staged\n' > .git/hooks/pre-commit
chmod +x .git/hooks/pre-commit
```

This replaces an existing pre-commit hook. If you have one, add the `keyguard --staged` line to it instead.

**Buy the report from the terminal** (needs `curl`; it orders on [our site](https://keyguard-production-c87baf31.up.railway.app) unless you set another with `--site`):

```bash
keyguard --report . > report.md
```

**Other ways to use it**

```bash
keyguard --write-baseline .          # accept the keys found now, so later scans report only new ones
keyguard --sarif . > keyguard.sarif  # for GitHub code scanning
```

Accept only worthless keys, such as test keys. `.keyguard-baseline` has a short hash of each key, not the key, and every scan prints how many findings it hid.

**For AI agents (MCP).** The agent can scan the folder it was started in and order the report. It never gets the keys from keyguard and cannot pay: you approve and pay.

```bash
claude mcp add keyguard -- keyguard --mcp
```

**With [pre-commit](https://pre-commit.com)** (needs Rust, the first run builds the scanner):

```yaml
- repo: https://github.com/Nurswizz/zec-keyguard
  rev: v0.4.1
  hooks: [{id: keyguard}]
```

**In GitHub Actions:**

```yaml
- uses: actions/checkout@v7
- uses: Nurswizz/zec-keyguard@main
```

Exit codes: 0 clean, 1 leaks found, 2 error. List files to skip in `.keyguardignore`.

**Website in demo mode** (the payment and the report are simulated, and the page says so)

```bash
cd web
echo "DEMO_MODE=true" > .env.local
npx next dev -p 3100
```

**Website with real payments:** see [SETUP.md](SETUP.md) (in Russian) and `web/.env.example`.

## 6. Testing

```bash
cargo test --manifest-path cli/Cargo.toml
cd web && npm test
```

**Try the whole flow by hand**

1. Put a public test seed phrase in an empty folder:
   ```bash
   mkdir /tmp/leak
   echo "seed = \"$(printf 'abandon %.0s' {1..11})about\"" > /tmp/leak/app.py
   ```
2. Scan it with `--json`. Expected: one `seed_phrase` finding, `critical`, line 1, and no seed words in the output.
3. Paste the output on http://localhost:3100 and buy the report. In demo mode the payment arrives by itself after about 8 seconds, then the report opens.

**Old commits matter:** on December 19, 2026 keyguard found 220 keys, phrases and wallet files in the git history of open source Zcash projects that were already gone from their current files. Most of them are test data. We did not check whether any of them hold funds.

**Compared with gitleaks**, a popular general secret scanner, on December 20, 2026:

| 56 files with a Zcash secret, 56 more with a broken one | keyguard 0.3.0 | gitleaks 8.30.1, default rules |
|---|---|---|
| Secrets found | 56 of 56 | 12 of 56 |
| False alarms on broken secrets | 2 of 56 | 12 of 56 |
| Found when hidden in base64, in hex or split into two strings | 8 of 12 | 0 of 12 |

We generated this set ourselves, for the 7 kinds of keys and phrases that keyguard supports, in 8 file types. So it shows what the default rules of gitleaks miss, not which scanner is better overall.

In 15 open source Zcash projects (about 18,600 files, without git history) keyguard reported 338 findings. 335 were correctly formed keys, phrases or wallet files, and 3 were false alarms. Judging by the code around them, the 335 are test and demo data; we did not check whether any hold funds.

The scripts, commands and full tables are in [benchmark](benchmark/README.md).

## 7. Project Limitations

- Wallet files are recognised only for zcashd and Zingo (and the older Zecwallet Lite). An encrypted wallet file is reported too.
- `--report` does not work in the Docker container of the scanner, which has no network on purpose.
- Not found: the raw bytes of a phrase in hex, base64 wrapped over several lines, and anything inside archives. Only English seed phrases are recognised.
- Seed phrase checksums are short, so false alarms are possible. A 24-word phrase with a wrong word is still reported in about 3 of 100 cases, or more often if it is wrapped over several lines.
- The AI report is advice, not a security audit.

**Tested with real money:** on December 19, 2026 we sold three reports on mainnet for 0.001 ZEC each, the first paid from a browser wallet and the second from [our build of Zingo PC](https://github.com/Nurswizz/zingo-pc-zcashme). The buyer was always us. The reports opened within about two and a half minutes of the site seeing the payment, and the AI cost under 2 cents each. On December 20 we sold a fourth report, again to ourselves, and the site paid for its own AI: it sent 0.0004 ZEC of its earnings to its Overpay account, and the account grew by 27 cents, while a report costs about one. For this run we raised the threshold, so the top-up started although credits were not low. During the same sale the AI provider was down. Nothing was charged for the failed tries, and after we added a second model the site wrote the report without a new payment. Now it switches to that model by itself.

**Built before the event:** nothing. **Reused:** the libraries listed above.

**Use of AI:** most of the code was written with Claude Code under the team's direction and checked with automated tests.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the structure.

## License

[MIT](LICENSE)
