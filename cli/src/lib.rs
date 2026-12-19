//! Finds Zcash secrets by decoding candidates, not just by matching their prefix.

mod baseline;
mod git;
mod history;
mod tree;
mod wallet;

use std::{collections::HashSet, fmt, ops::Range, sync::LazyLock};

use base64::{
    Engine, alphabet,
    engine::{DecodePaddingMode, GeneralPurpose, GeneralPurposeConfig},
};
use bech32::{Bech32, primitives::decode::CheckedHrpstring};
use bip39::{Language, Mnemonic};
use regex::{Regex, bytes};
use serde::Serialize;
use sha2::{Digest, Sha256};
use zcash_address::unified::{Encoding, Ufvk, Uivk};

pub use baseline::{BASELINE_FILE, Baseline};
pub use git::Repository;
pub use history::{scan_history, scan_staged, short_commit};
pub use tree::{Finding, MAX_FILE_BYTES, Report, scan_tree};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    WalletFile,
    SeedPhrase,
    SaplingSpendingKey,
    TransparentPrivateKey,
    UnifiedFullViewingKey,
    UnifiedIncomingViewingKey,
    SaplingViewingKey,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Severity {
    Critical,
    High,
}

impl Kind {
    /// Critical if the secret can spend funds, high if it can only view them.
    pub fn severity(self) -> Severity {
        match self {
            Kind::WalletFile
            | Kind::SeedPhrase
            | Kind::SaplingSpendingKey
            | Kind::TransparentPrivateKey => Severity::Critical,
            Kind::UnifiedFullViewingKey
            | Kind::UnifiedIncomingViewingKey
            | Kind::SaplingViewingKey => Severity::High,
        }
    }
}

impl fmt::Display for Kind {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        self.serialize(f)
    }
}

impl fmt::Display for Severity {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        self.serialize(f)
    }
}

/// Where a secret is, never the secret itself.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct Hit {
    pub line: usize,
    pub kind: Kind,
    /// A hash that is equal for equal secrets. It is never printed, only a baseline file has it.
    #[serde(skip)]
    pub(crate) id: u64,
}

/// Length of a ZIP 32 Sapling extended key, spending or full viewing.
const SAPLING_EXTENDED_KEY_BYTES: usize = 169;

const BECH32_PATTERN: &str = concat!(
    "(?i)(?:uview|uviewtest|uviewregtest|uvf|uvftest|uvfregtest",
    "|uivk|uivktest|uivkregtest|uvi|uvitest|uviregtest",
    "|secret-extended-key-(?:main|test|regtest)",
    "|zxviews|zxviewtestsapling|zxviewregtestsapling)",
    "1[02-9ac-hj-np-z]+",
);
static BECH32_KEY: LazyLock<Regex> = LazyLock::new(|| Regex::new(BECH32_PATTERN).unwrap());
static BECH32_IN_BINARY: LazyLock<bytes::Regex> =
    LazyLock::new(|| bytes::Regex::new(&format!("(?-u){BECH32_PATTERN}")).unwrap());
static BASE58_RUN: LazyLock<Regex> =
    LazyLock::new(|| Regex::new("[1-9A-HJ-NP-Za-km-z]{51,}").unwrap());
// Escapes such as \n are matched on their own so they do not stick to the next word.
// Code punctuation is matched as a non-word, which ends a phrase.
static WORD: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\\[nrt]|[A-Za-z]+|[({}!=;<>&$@%^~?]+").unwrap());

// The shortest secret has about 50 characters, which is 60 and more in base64 and 90 in hex.
static BASE64_RUN: LazyLock<Regex> =
    LazyLock::new(|| Regex::new("[A-Za-z0-9+/_-]{60,}={0,2}").unwrap());
static HEX_RUN: LazyLock<Regex> = LazyLock::new(|| Regex::new("(?:[0-9a-fA-F]{2}){45,}").unwrap());
static BASE64: GeneralPurpose = GeneralPurpose::new(
    &alphabet::STANDARD,
    GeneralPurposeConfig::new().with_decode_padding_mode(DecodePaddingMode::Indifferent),
);
// Where code or JSON splits one value: "a" + "b", "a" "b" or a\nb.
static GLUE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"["']\s*\+?\s*["']|\\r?\\?n"#).unwrap());

/// Where a secret starts, its kind and its hash.
type Found = (usize, Kind, u64);

pub fn scan_text(text: &str) -> Vec<Hit> {
    let mut found = keys(text);
    found.extend(phrases(text));
    let split: Vec<_> = split_keys(text)
        .into_iter()
        .filter(|key| !found.contains(key))
        .collect();
    found.extend(split);
    found.extend(encoded_secrets(text));
    found.sort_by_key(|(at, ..)| *at);

    let (mut line, mut counted) = (1, 0);
    found
        .into_iter()
        .map(|(at, kind, id)| {
            line += text[counted..at].matches('\n').count();
            counted = at;
            Hit { line, kind, id }
        })
        .collect()
}

/// Finds bech32 keys that a binary file stores as text, as the SQLite wallets do with viewing keys.
/// There are no lines, so all are reported on line 1.
pub(crate) fn scan_binary(content: &[u8]) -> Vec<Hit> {
    BECH32_IN_BINARY
        .find_iter(content)
        .filter_map(|m| {
            let key = str::from_utf8(m.as_bytes()).ok()?;
            // The next value may follow without a gap, and its first letter then looks like a part of the key.
            let (key, kind) = [key, &key[..key.len() - 1]]
                .into_iter()
                .find_map(|key| Some((key, bech32_kind(key)?)))?;
            Some(Hit {
                line: 1,
                kind,
                id: hash(key.to_lowercase()),
            })
        })
        .collect()
}

/// Baseline files keep this value, so it must never change. It does not reveal a random secret, but
/// whoever has the secret can check whether it is in the list.
pub(crate) fn hash(secret: impl AsRef<[u8]>) -> u64 {
    let digest = Sha256::new()
        .chain_update(b"zec-keyguard baseline v1\0")
        .chain_update(secret)
        .finalize();
    u64::from_be_bytes(*digest.first_chunk().unwrap())
}

fn keys(text: &str) -> Vec<Found> {
    let mut found = bech32_keys(text);
    found.extend(wif_keys(text).map(|(at, id)| (at, Kind::TransparentPrivateKey, id)));
    found
}

fn phrases(text: &str) -> impl Iterator<Item = Found> {
    seed_phrases(text)
        .into_iter()
        .map(|(at, id)| (at, Kind::SeedPhrase, id))
}

/// Keys written as several strings. Phrases are left out, because there the gap is a part of the secret.
fn split_keys(text: &str) -> Vec<Found> {
    let mut joined = String::new();
    // Where each piece starts in the joined text and in the original.
    let mut pieces = vec![(0, 0)];
    let mut end = 0;
    for glue in GLUE.find_iter(text) {
        joined.push_str(&text[end..glue.start()]);
        end = glue.end();
        pieces.push((joined.len(), end));
    }
    if pieces.len() == 1 {
        return Vec::new();
    }
    joined.push_str(&text[end..]);
    keys(&joined)
        .into_iter()
        .map(|(at, kind, id)| {
            let (joined_start, start) =
                pieces[pieces.partition_point(|(start, _)| *start <= at) - 1];
            (start + at - joined_start, kind, id)
        })
        .collect()
}

/// Secrets inside base64 or hex that decodes to text, each reported where the encoded run starts.
fn encoded_secrets(text: &str) -> Vec<Found> {
    let base64 = BASE64_RUN.find_iter(text).filter_map(|run| {
        let standard = run.as_str().replace('-', "+").replace('_', "/");
        Some((run.start(), BASE64.decode(standard).ok()?))
    });
    let hex = HEX_RUN.find_iter(text).map(|run| {
        let hex = run.as_str();
        let bytes = (0..hex.len())
            .step_by(2)
            .map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap());
        (run.start(), bytes.collect())
    });
    base64
        .chain(hex)
        .filter_map(|(at, bytes): (usize, Vec<u8>)| Some((at, String::from_utf8(bytes).ok()?)))
        .flat_map(|(at, decoded)| {
            let found: Vec<_> = keys(&decoded)
                .into_iter()
                .chain(phrases(&decoded))
                .collect();
            found.into_iter().map(move |(_, kind, id)| (at, kind, id))
        })
        .collect()
}

fn bech32_keys(text: &str) -> Vec<Found> {
    BECH32_KEY
        .find_iter(text)
        .filter_map(|m| {
            let key = m.as_str();
            Some((m.start(), bech32_kind(key)?, hash(key.to_lowercase())))
        })
        .collect()
}

fn bech32_kind(key: &str) -> Option<Kind> {
    if Ufvk::decode(key).is_ok() {
        return Some(Kind::UnifiedFullViewingKey);
    }
    if Uivk::decode(key).is_ok() {
        return Some(Kind::UnifiedIncomingViewingKey);
    }
    let sapling = CheckedHrpstring::new::<Bech32>(key).ok()?;
    if sapling.byte_iter().len() != SAPLING_EXTENDED_KEY_BYTES {
        return None;
    }
    let spending = sapling
        .hrp()
        .to_lowercase()
        .starts_with("secret-extended-key-");
    Some(if spending {
        Kind::SaplingSpendingKey
    } else {
        Kind::SaplingViewingKey
    })
}

/// Tries every position, because a key may be glued to other base58 characters.
fn wif_keys(text: &str) -> impl Iterator<Item = (usize, u64)> {
    BASE58_RUN.find_iter(text).flat_map(|run| {
        let key = run.as_str();
        (0..key.len()).filter_map(move |i| Some((run.start() + i, hash(wif_prefix(&key[i..])?))))
    })
}

fn wif_prefix(text: &str) -> Option<&str> {
    // The version and length fix the first character: 5 and 9 are uncompressed, K, L and c compressed.
    let length = match text.as_bytes()[0] {
        b'5' | b'9' => 51,
        b'K' | b'L' | b'c' => 52,
        _ => return None,
    };
    let key = text.get(..length)?;
    let payload = bs58::decode(key).with_check(None).into_vec().ok()?;
    let is_wif = matches!(payload[0], 0x80 | 0xEF)
        && (payload.len() == 33 || payload.len() == 34 && payload[33] == 1);
    is_wif.then_some(key)
}

/// Words may be separated by spaces, quotes, commas, digits and the like, which covers arrays and numbered lists.
fn seed_phrases(text: &str) -> Vec<(usize, u64)> {
    let tokens: Vec<_> = WORD
        .find_iter(text)
        .filter(|m| !m.as_str().starts_with('\\'))
        .collect();
    let mut words: Vec<(usize, Option<u16>)> = tokens
        .iter()
        .map(|m| {
            (
                m.start(),
                Language::English.find_word(&m.as_str().to_ascii_lowercase()),
            )
        })
        .collect();
    let gaps: Vec<String> = tokens
        .windows(2)
        .map(|pair| text[pair[0].end()..pair[1].start()].replace(|c: char| c.is_ascii_digit(), ""))
        .collect();
    let long = long_runs(&words, &gaps);

    let mut found = Vec::new();
    // Longest first, and each word is used once, so a 24-word phrase is not also reported as a 12-word one.
    for length in [24, 21, 18, 15, 12] {
        for start in 0..(words.len() + 1).saturating_sub(length) {
            let in_long_run = long
                .iter()
                .any(|run| run.start <= start && start + length <= run.end);
            let window = &mut words[start..start + length];
            if !(in_long_run && length < 21) && is_seed_phrase(window) {
                let words: Vec<u8> = window
                    .iter()
                    .flat_map(|(_, word)| word.unwrap_or_default().to_be_bytes())
                    .collect();
                found.push((window[0].0, hash(words)));
                window.fill((0, None));
            }
        }
    }
    found
}

/// Runs of 24 to 27 evenly separated words: one long phrase, maybe with a word like "seed" next to it.
/// When its checksum is wrong, a shorter part of it that passes does so by chance.
fn long_runs(words: &[(usize, Option<u16>)], gaps: &[String]) -> Vec<Range<usize>> {
    let mut runs = Vec::new();
    let mut start = 0;
    for end in 1..=words.len() {
        let goes_on = end < words.len()
            && words[end].1.is_some()
            && words[end - 1].1.is_some()
            && (end - 1 == start || gaps[end - 1] == gaps[end - 2]);
        if goes_on {
            continue;
        }
        if (24..=27).contains(&(end - start)) {
            runs.push(start..end);
        }
        // The word before another kind of gap may also start the next run.
        let shared = end < words.len() && end - start > 1 && words[end].1.is_some();
        start = if shared { end - 1 } else { end };
    }
    runs
}

fn is_seed_phrase(window: &[(usize, Option<u16>)]) -> bool {
    let Some(words) = window
        .iter()
        .map(|(_, word)| *word)
        .collect::<Option<Vec<u16>>>()
    else {
        return false;
    };
    // Strictly alphabetical words are a copy of the BIP39 list, not a phrase.
    if words.is_sorted_by(|a, b| a < b) {
        return false;
    }
    // A random phrase hardly ever repeats words, while lists of booleans or CSS properties do and
    // often pass the short checksum. The exception is one word and its checksum ("abandon ... about").
    let distinct = words.iter().collect::<HashSet<_>>().len();
    let one_word_and_checksum = distinct == 2
        && words[..words.len() - 1]
            .iter()
            .all(|&word| word == words[0]);
    if distinct * 4 < words.len() * 3 && !one_word_and_checksum {
        return false;
    }
    let list = Language::English.word_list();
    let phrase: Vec<&str> = words.iter().map(|&i| list[i as usize]).collect();
    Mnemonic::parse_in_normalized(Language::English, &phrase.join(" ")).is_ok()
}

#[cfg(test)]
mod tests {
    use base64::prelude::{BASE64_STANDARD as STANDARD, BASE64_URL_SAFE_NO_PAD as URL_SAFE_NO_PAD};
    use zcash_address::unified::{Container, Revision};
    use zcash_protocol::consensus::NetworkType;

    use super::*;

    // Public test vectors from the zcash_address documentation.
    const UFVK: &str = "uview1cgrqnry478ckvpr0f580t6fsahp0a5mj2e9xl7hv2d2jd4ldzy449mwwk2l9yeuts85wjls6hjtghdsy5vhhvmjdw3jxl3cxhrg3vs296a3czazrycrr5cywjhwc5c3ztfyjdhmz0exvzzeyejamyp0cr9z8f9wj0953fzht0m4lenk94t70ruwgjxag2tvp63wn9ftzhtkh20gyre3w5s24f6wlgqxnjh40gd2lxe75sf3z8h5y2x0atpxcyf9t3em4h0evvsftluruqne6w4sm066sw0qe5y8qg423grple5fftxrqyy7xmqmatv7nzd7tcjadu8f7mqz4l83jsyxy4t8pkayytyk7nrp467ds85knekdkvnd7hqkfer8mnqd7pv";
    const UIVK: &str = "uivk1djetqg3fws7y7qu5tekynvcdhz69gsyq07ewvppmzxdqhpfzdgmx8urnkqzv7ylz78ez43ux266pqjhecd59fzhn7wpe6zarnzh804hjtkyad25ryqla5pnc8p5wdl3phj9fczhz64zprun3ux7y9jc08567xryumuz59rjmg4uuflpjqwnq0j0tzce0x74t4tv3gfjq7nczkawxy6y7hse733ae3vw7qfjd0ss0pytvezxp42p6rrpzeh6t2zrz7zpjk0xhngcm6gwdppxs58jkx56gsfflugehf5vjlmu7vj3393gj6u37wenavtqyhdvcdeaj86s6jczl4zq";
    const SEED_24: &str = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon art";

    fn kinds(text: &str) -> Vec<Kind> {
        scan_text(text).into_iter().map(|f| f.kind).collect()
    }

    fn sapling(hrp: &str) -> String {
        bech32::encode::<bech32::Bech32>(bech32::Hrp::parse(hrp).unwrap(), &[7u8; 169]).unwrap()
    }

    fn wif(version: u8) -> String {
        let mut payload = vec![version];
        payload.extend([1u8; 32]);
        payload.push(1);
        bs58::encode(payload).with_check().into_string()
    }

    /// Swaps the last character, which breaks any checksum.
    fn corrupt(key: &str) -> String {
        let last = if key.ends_with('q') { 'p' } else { 'q' };
        format!("{}{last}", &key[..key.len() - 1])
    }

    #[test]
    fn finds_every_key_kind() {
        for (text, kind) in [
            (UFVK.to_string(), Kind::UnifiedFullViewingKey),
            (UIVK.to_string(), Kind::UnifiedIncomingViewingKey),
            (
                sapling("secret-extended-key-main"),
                Kind::SaplingSpendingKey,
            ),
            (
                sapling("secret-extended-key-test"),
                Kind::SaplingSpendingKey,
            ),
            (sapling("zxviews"), Kind::SaplingViewingKey),
            (sapling("zxviewtestsapling"), Kind::SaplingViewingKey),
            (wif(0x80), Kind::TransparentPrivateKey),
            (wif(0xEF), Kind::TransparentPrivateKey),
            (SEED_24.to_string(), Kind::SeedPhrase),
        ] {
            assert_eq!(kinds(&format!("const KEY = \"{text}\";")), [kind], "{text}");
        }
    }

    #[test]
    fn ignores_candidates_with_a_broken_checksum() {
        for key in [
            UFVK.to_string(),
            UIVK.to_string(),
            sapling("secret-extended-key-main"),
            wif(0x80),
        ] {
            assert!(kinds(&corrupt(&key)).is_empty(), "{key}");
        }
        assert!(kinds(&SEED_24.replace("art", "zoo")).is_empty());
    }

    #[test]
    fn a_24_word_phrase_with_a_wrong_word_is_not_reported_as_a_shorter_one() {
        let list = Language::English.word_list();
        let mut reported = 0;
        for i in 0..200 {
            let mut words: Vec<String> = phrase_of(24, i).split(' ').map(String::from).collect();
            words[(i as usize * 7) % 24] = list[(i as usize * 131 + 5) % 2048].into();
            if Mnemonic::parse_in_normalized(Language::English, &words.join(" ")).is_ok() {
                continue;
            }
            for text in [
                format!("SEED=\"{}\"", words.join(" ")),
                format!("restore --seed {}", words.join(" ")),
                format!("[\"{}\"]", words.join("\", \"")),
            ] {
                reported += kinds(&text).len();
            }
        }
        assert!(reported <= 30, "{reported} of 600");
    }

    #[test]
    fn finds_a_short_phrase_next_to_other_words_of_the_list() {
        let seed = phrase(12);
        for text in [
            format!("secret seed phrase {seed}"),
            format!("restore --seed {seed} --birthday 1"),
            format!("{seed}\n{}", phrase_of(12, 5)),
        ] {
            assert!(!kinds(&text).is_empty(), "{text}");
        }
    }

    #[test]
    fn finds_secrets_in_base64_and_hex() {
        let key = sapling("secret-extended-key-main");
        for (secret, kind) in [
            (phrase(24), Kind::SeedPhrase),
            (key, Kind::SaplingSpendingKey),
            (wif(0x80), Kind::TransparentPrivateKey),
        ] {
            let hex: String = secret.bytes().map(|b| format!("{b:02x}")).collect();
            for encoded in [
                STANDARD.encode(&secret),
                STANDARD.encode(format!("{secret}\n")),
                URL_SAFE_NO_PAD.encode(&secret),
                hex.to_uppercase(),
                hex,
            ] {
                let hits = scan_text(&format!("a: 1\nseed: {encoded}\n"));
                assert_eq!(hits.len(), 1, "{encoded}");
                assert_eq!((hits[0].line, hits[0].kind), (2, kind));
                assert_eq!(hits[0].id, scan_text(&secret)[0].id);
            }
        }
        assert!(kinds(&STANDARD.encode(corrupt(&wif(0x80)))).is_empty());
    }

    #[test]
    fn finds_a_key_split_into_strings() {
        for key in [sapling("secret-extended-key-main"), wif(0x80), UFVK.into()] {
            let (a, b) = key.split_at(40);
            for glue in ["\" + \"", "' +\n    '", "\"\n    \"", "\\n"] {
                let hits = scan_text(&format!("x\nkey = \"{a}{glue}{b}\""));
                assert_eq!(hits.len(), 1, "{glue:?}");
                assert_eq!((hits[0].line, hits[0].id), (2, scan_text(&key)[0].id));
            }
        }
        assert_eq!(kinds(&format!("\"{}\" + \"x\"", wif(0x80))).len(), 1);
    }

    #[test]
    fn ignores_public_addresses_and_prose() {
        assert!(
            kinds("t1Hsc1LR8yKnbbe3twRp88p6vFfC5t7DLbs uview1 secret-extended-key-main1")
                .is_empty()
        );
        assert!(kinds("about the art of being able to abandon a project").is_empty());
    }

    #[test]
    fn finds_a_seed_phrase_written_as_an_array() {
        let words: Vec<String> = SEED_24.split(' ').map(|w| format!("\"{w}\"")).collect();
        assert_eq!(
            kinds(&format!("[{}]", words.join(", "))),
            [Kind::SeedPhrase]
        );
    }

    #[test]
    fn reports_the_line_and_never_the_secret() {
        let findings = scan_text(&format!("first\nsecond\nkey={UFVK}\n"));
        assert_eq!(findings[0].line, 3);
        let shown = serde_json::to_string(&findings).unwrap();
        assert!(!shown.contains(&UFVK[..20]), "{shown}");
    }

    #[test]
    fn the_same_secret_has_the_same_id_in_any_notation() {
        let id = |text: &str| scan_text(text)[0].id;
        assert_eq!(
            id(SEED_24),
            id(&SEED_24.to_uppercase().replace(' ', "\",\n\""))
        );
        assert_eq!(id(UFVK), id(&format!("key={}", UFVK.to_uppercase())));
        assert_eq!(id(&wif(0x80)), id(&format!("1{}", wif(0x80))));
        assert_ne!(id(SEED_24), id(&phrase(24)));
        assert_ne!(id(&wif(0x80)), id(&wif(0xEF)));
    }

    #[test]
    fn the_id_of_a_secret_never_changes() {
        let seed = format!("{}about", "abandon ".repeat(11));
        assert_eq!(scan_text(&seed)[0].id, 0x793c_d1a3_7977_5520);
    }

    #[test]
    fn spending_keys_are_critical_and_viewing_keys_high() {
        assert_eq!(Kind::SeedPhrase.severity(), Severity::Critical);
        assert_eq!(Kind::SaplingSpendingKey.severity(), Severity::Critical);
        assert_eq!(Kind::UnifiedFullViewingKey.severity(), Severity::High);
    }

    fn phrase(words: usize) -> String {
        phrase_of(words, 0)
    }

    fn phrase_of(words: usize, variant: u8) -> String {
        let entropy: Vec<u8> = (1..=words / 3 * 4)
            .map(|i| {
                ((i * 37) as u8).wrapping_mul(variant.wrapping_mul(2).wrapping_add(1)) ^ variant
            })
            .collect();
        Mnemonic::from_entropy(&entropy).unwrap().to_string()
    }

    #[test]
    fn finds_unified_keys_of_every_network_and_revision() {
        let (_, _, ufvk) = Ufvk::decode(UFVK).unwrap();
        let (_, _, uivk) = Uivk::decode(UIVK).unwrap();
        for network in [NetworkType::Main, NetworkType::Test, NetworkType::Regtest] {
            for revision in [Revision::R0, Revision::R2] {
                let items = ufvk.items_as_parsed().to_vec();
                let key = Ufvk::try_from_items(revision, items)
                    .unwrap()
                    .encode(&network);
                assert_eq!(kinds(&key), [Kind::UnifiedFullViewingKey], "{key}");

                let items = uivk.items_as_parsed().to_vec();
                let key = Uivk::try_from_items(revision, items)
                    .unwrap()
                    .encode(&network);
                assert_eq!(kinds(&key), [Kind::UnifiedIncomingViewingKey], "{key}");
            }
        }
    }

    #[test]
    fn finds_regtest_sapling_and_uppercase_keys() {
        assert_eq!(
            kinds(&sapling("secret-extended-key-regtest")),
            [Kind::SaplingSpendingKey]
        );
        assert_eq!(
            kinds(&sapling("zxviewregtestsapling")),
            [Kind::SaplingViewingKey]
        );
        assert_eq!(kinds(&UFVK.to_uppercase()), [Kind::UnifiedFullViewingKey]);
    }

    #[test]
    fn ignores_payloads_of_the_wrong_shape() {
        let hrp = bech32::Hrp::parse("zxviews").unwrap();
        assert!(kinds(&bech32::encode::<bech32::Bech32>(hrp, &[7u8; 32]).unwrap()).is_empty());
        let mut payload = [1u8; 34];
        payload[0] = 0x80;
        payload[33] = 2;
        assert!(kinds(&bs58::encode(payload).with_check().into_string()).is_empty());
    }

    #[test]
    fn finds_an_uncompressed_wif() {
        for version in [0x80, 0xEF] {
            let mut payload = [1u8; 33];
            payload[0] = version;
            assert_eq!(
                kinds(&bs58::encode(payload).with_check().into_string()),
                [Kind::TransparentPrivateKey]
            );
        }
    }

    #[test]
    fn finds_secrets_glued_to_an_escape_sequence() {
        assert_eq!(
            kinds(&format!(r"A=1\n{}\nB=2", wif(0x80))),
            [Kind::TransparentPrivateKey]
        );
        assert_eq!(
            kinds(&format!(r"A=1\n{}\nB=2", phrase(12))),
            [Kind::SeedPhrase]
        );
    }

    #[test]
    fn finds_seed_phrases_of_every_length_once() {
        for words in [12, 15, 18, 21, 24] {
            assert_eq!(kinds(&phrase(words)), [Kind::SeedPhrase], "{words} words");
            assert_eq!(
                kinds(&format!("seed phrase: {}", phrase(words))),
                [Kind::SeedPhrase],
                "{words} words"
            );
        }
    }

    #[test]
    fn finds_a_seed_phrase_split_over_numbered_lines() {
        let lines: Vec<String> = phrase(12)
            .split(' ')
            .enumerate()
            .map(|(i, w)| format!("{}. {w}", i + 1))
            .collect();
        let hits = scan_text(&format!("backup:\n{}", lines.join("\n")));
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].line, 2);
    }

    #[test]
    fn ignores_the_bip39_word_list() {
        assert!(kinds(&Language::English.word_list().join("\n")).is_empty());
    }

    #[test]
    fn ignores_repeated_words_and_code_that_passes_the_checksum() {
        assert!(kinds(&"all, ".repeat(12)).is_empty());
        // Seen in the litrs crate: 14 x "check" and then "test" is a valid 15-word checksum.
        let code = "check!('+');\n".repeat(14) + "}\n\n#[test]\n";
        assert!(kinds(&code).is_empty());
    }

    #[test]
    fn ignores_lists_of_booleans_and_css_properties() {
        // Both pass the checksum and were seen in web dependencies.
        let booleans = "false,false,true,true,true,true,true,true,true,true,true,true";
        let css = r#""color","border-top-color","border-right-color","border-bottom-color","border-left""#;
        for text in [booleans, css] {
            assert!(
                Mnemonic::parse_in_normalized(
                    Language::English,
                    &text.replace(|c: char| !c.is_alphabetic(), " ")
                )
                .is_ok()
            );
            assert!(kinds(text).is_empty(), "{text}");
        }
    }

    #[test]
    fn reports_hits_in_line_order() {
        let text = format!("{}\n{}\n{UFVK}", phrase(12), wif(0x80));
        let lines: Vec<usize> = scan_text(&text).iter().map(|f| f.line).collect();
        assert_eq!(lines, [1, 2, 3]);
    }
}
