# Threat model

What zec-keyguard protects, and what it does not. Test files are under `cli/tests/` and `web/src/lib/`. "Live" means it happened with real ZEC, as the [README](../README.md#7-project-limitations) describes.

## The scanner

| What is protected | From whom | How | What proves it | What is NOT protected |
|---|---|---|---|---|
| The key itself | Anyone who reads the terminal, a CI log or a pull request | The output has the path, line, kind and severity, and with `--history` the commit id. A key in a file name is hidden | `cli.rs`: `a_leak_exits_one_and_is_reported_without_the_secret`, `a_secret_in_a_file_name_is_found_but_not_shown`. `git.rs`: `no_output_shows_a_secret_or_commit_data` | The output says where to look. In a public repository, anyone can open that line |
| Your code | Us and the network | Only `--report` and `--mcp` use the network, and only for an order. They send four fields. In Docker the scanner has no network at all | `report.rs`: `a_report_is_bought_from_the_terminal` checks the exact request. `compose.yaml`: `network_mode: none` | File paths can be revealing. Read them before you order |
| Your computer, while it scans a stranger's repository | Whoever prepared the repository | Git runs with hooks, the file system monitor and the fetching of missing objects turned off, and only with commands that ignore filters and pagers | `git.rs`: `a_hostile_repository_runs_no_code` sets more than ten traps and shows that plain git falls into one | A bug in git itself |
| Your terminal | A dishonest report site | Control characters are removed from everything the site sends | `report.rs`: `a_report_is_bought_from_the_terminal` | The advice in the text. Read it before you follow it |
| Your keys and money, when an AI agent runs the scanner | An agent misled by a text it read | It gets places, not keys. It scans only the folder the server was started in, can order only what that server found, cannot choose the site and cannot pay | `mcp.rs` | The agent may read files by itself, without keyguard. It can make unpaid orders, and started in a home folder it can scan all of it |
| A baseline that hides a real key | Someone who edits `.keyguard-baseline` | Every scan prints how many findings were hidden. A new key in an accepted file is still reported | `cli.rs`, `git.rs` | Review changes of that file. Whoever already has a key can check whether it is listed |
| The findings on their way to the site | Someone on the network | `--report` refuses plain `http://`, except for this computer | `report.rs`: `findings_are_not_sent_over_plain_http_to_another_computer` | The site you choose. Check its address |

## The report site

| What is protected | From whom | How | What proves it | What is NOT protected |
|---|---|---|---|---|
| A key pasted by mistake | Our server | The browser reads the text and keeps only the four fields. The server refuses any other field, and an error never repeats what was pasted | `findings.test.ts`, `server/validate.test.ts` | A key typed inside a path |
| An order and its report | Other people | The order number is random, and the browser does not send the link to other sites | `server/orders.test.ts`, `next.config.ts` | Anyone who has the link can open the report. Whoever runs the site sees the four fields, and so do Overpay and the AI provider |
| The text of the report | A file path written as an order to the AI | Paths go to the model as data, not as instructions. The page shows the answer as text, without links or HTML | `server/report.test.ts`, `findings-report.test.ts` | The model can still be wrong or misled. The report is advice, not an audit |
| The buyer's payment | Mistakes, a chain reorganisation, a crash | Each order has its own shielded address. The report starts after 3 confirmations, and a failed try is repeated without a new payment | `server/orders.test.ts`. Live: four sales, all to ourselves | There is no automatic refund. If every try fails, the page shows the order ID, and we have to sort it out by hand |
| The site's ZEC | Bugs in our own code | Only the top-up module can spend. It is off by default, has a daily cap and a reserve, writes its intent before it sends, and stops if the Overpay address changes | `server/topup.test.ts`. Live: one top-up of 0.0004 ZEC | Someone who takes over the server can take the whole wallet, so keep little in it |
| The wallet server | The internet | In Docker its port is open only to the site | `compose.live.yaml` | Without Docker it is up to you to keep the port closed |
| The site's availability | One client that sends too many requests | 30 new orders and 300 order checks a minute, and a limit on the size of a request | `server/rate-limit.test.ts`, `server/validate.test.ts` | A real flood. Behind a proxy without `TRUST_PROXY=true` all clients share one limit |

## What a clean result does not mean

- **It is not proof that there is no leak.** Archives, seed phrases in other languages and the raw bytes of a phrase in hex are not found. See [Project Limitations](../README.md#7-project-limitations).
- **Deleting a key does not make it safe.** Copies may already exist, so move the funds to a new wallet first. A viewing key cannot be revoked at all.
- **The pre-commit hook can be skipped** with `git commit --no-verify`. The GitHub Action is the second check.
- **The release files are not signed.** `SHA256SUMS` shows that a download is complete, not who built it. You can build the scanner from source.
