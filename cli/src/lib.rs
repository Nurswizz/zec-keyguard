//! Finds Zcash secrets by decoding candidates, not just by matching their prefix.

#[cfg(test)]
mod tests {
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
            (sapling("secret-extended-key-main"), Kind::SaplingSpendingKey),
            (sapling("secret-extended-key-test"), Kind::SaplingSpendingKey),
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
        for key in [UFVK.to_string(), UIVK.to_string(), sapling("secret-extended-key-main"), wif(0x80)] {
            assert!(kinds(&corrupt(&key)).is_empty(), "{key}");
        }
        assert!(kinds(&SEED_24.replace("art", "zoo")).is_empty());
    }

    #[test]
    fn ignores_public_addresses_and_prose() {
        assert!(kinds("t1Hsc1LR8yKnbbe3twRp88p6vFfC5t7DLbs uview1 secret-extended-key-main1").is_empty());
        assert!(kinds("about the art of being able to abandon a project").is_empty());
    }

    #[test]
    fn finds_a_seed_phrase_written_as_an_array() {
        let words: Vec<String> = SEED_24.split(' ').map(|w| format!("\"{w}\"")).collect();
        assert_eq!(kinds(&format!("[{}]", words.join(", "))), [Kind::SeedPhrase]);
    }

    #[test]
    fn reports_the_line_and_never_the_secret() {
        let findings = scan_text(&format!("first\nsecond\nkey={UFVK}\n"));
        assert_eq!(findings[0].line, 3);
        let shown = serde_json::to_string(&findings).unwrap();
        assert!(!shown.contains(&UFVK[..20]), "{shown}");
    }

    #[test]
    fn spending_keys_are_critical_and_viewing_keys_high() {
        assert_eq!(Kind::SeedPhrase.severity(), Severity::Critical);
        assert_eq!(Kind::SaplingSpendingKey.severity(), Severity::Critical);
        assert_eq!(Kind::UnifiedFullViewingKey.severity(), Severity::High);
    }
}
