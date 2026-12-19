# Benchmark

Run on December 19, 2026 with [keyguard 0.2.0](https://github.com/Nurswizz/zec-keyguard/releases/tag/v0.2.0) and [gitleaks 8.30.1](https://github.com/gitleaks/gitleaks/releases/tag/v8.30.1), both with default settings. The scripts need Python 3.10 or newer.

## Generated secrets

```bash
python3 benchmark/synthetic.py path/to/keyguard path/to/gitleaks
```

Each file holds one random secret that was never used. We chose the kinds that keyguard supports, so this shows what the default rules of gitleaks miss, not which scanner is better overall.

| Kind | keyguard | gitleaks |
|---|---|---|
| Seed phrase, 12 words | 8/8 | 0/8 |
| Seed phrase, 24 words | 8/8 | 0/8 |
| Sapling spending key | 8/8 | 0/8 |
| Transparent private key | 8/8 | 6/8 |
| Unified full viewing key | 8/8 | 0/8 |
| Unified incoming viewing key | 8/8 | 6/8 |
| Sapling viewing key | 8/8 | 0/8 |
| **Found** | **56/56** | **12/56** |
| **False alarms** on the same secrets with one word or character changed | 7/56 | 12/56 |
| **Found** when the secret is in base64, in hex or split into two strings | 0/12 | 0/12 |

All 7 false alarms of keyguard are 24-word phrases. Such a phrase contains 34 shorter runs of words, and each can pass the short BIP39 checksum by chance. So keyguard still reports about 7 in 10 phrases of 24 words that have one wrong word.

## Real projects

```bash
python3 benchmark/projects.py path/to/keyguard
```

Scans 15 open source Zcash projects at the commits in `projects.txt`, 18,597 files, without git history. We chose the projects before the first scan.

There are 309 findings in 11 projects and none in the other 4. We then checked them by hand:

- 306 are correctly formed keys, phrases or wallet files. Judging by the path and the code around them, they are test data, documentation and demo values. We did not check whether any of them hold funds.
- 3 are false alarms: lines 36 and 84 of `src/test/data/base58_keys_invalid.json` in zcash/zcash, and line 19 of `zodlTests/BackupFlowTests/RecoveryPhraseBackupTests.swift` in zodl-inc/zodl-ios.
