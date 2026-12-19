use std::sync::LazyLock;

use regex::bytes::Regex;

use crate::{Hit, Kind, hash};

/// Magic number of a Berkeley DB btree, at this offset. zcashd keeps wallet.dat in this format.
const BTREE: (usize, [u8; 4]) = (12, 0x0005_3162_u32.to_le_bytes());

/// Records with keys or a seed that zcashd has and Bitcoin Core does not. Each name follows its length.
static ZCASHD_RECORD: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"(?-u)\x04zkey|\x05czkey|\x07sapzkey|\x08csapzkey",
        r"|\x0emnemonicphrase|\x0fcmnemonicphrase",
    ))
    .unwrap()
});

/// Recognises a whole wallet file, whose keys are stored as raw bytes or encrypted.
pub(crate) fn wallet_file(name: &str, bytes: &[u8]) -> Option<Hit> {
    (is_zcashd(bytes) || is_zingo(name, bytes)).then(|| Hit {
        line: 1,
        kind: Kind::WalletFile,
        id: hash(bytes),
    })
}

fn is_zcashd(bytes: &[u8]) -> bool {
    let (at, magic) = BTREE;
    bytes.get(at..at + magic.len()) == Some(&magic) && ZCASHD_RECORD.is_match(bytes)
}

/// The format has no magic number, only a version, so the name has to match too.
fn is_zingo(name: &str, bytes: &[u8]) -> bool {
    let file = name.rsplit('/').next().unwrap_or(name);
    let named = ["zingo-wallet", "zecwallet-light-wallet"]
        .iter()
        .any(|prefix| file.starts_with(prefix))
        && file.ends_with(".dat");
    let version = bytes.first_chunk().map(|&start| u64::from_le_bytes(start));
    named && version.is_some_and(|version| (1..1000).contains(&version))
}
