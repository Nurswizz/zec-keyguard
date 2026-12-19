"""Generates Zcash secrets in ordinary files and counts how many each scanner finds.

The secrets are random, valid and were never used.
Usage: python3 benchmark/synthetic.py <keyguard> <gitleaks>
"""

import base64
import hashlib
import json
import random
import subprocess
import sys
import tempfile
import urllib.request
from pathlib import Path

WORDS_URL = "https://raw.githubusercontent.com/bitcoin/bips/master/bip-0039/english.txt"
WORDS_SHA256 = "2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda"
BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
BECH32 = "qpzry9x8gf2tvdw0s3jn54khce6mua7l"
BECH32_CHECKSUM, BECH32M_CHECKSUM = 1, 0x2BC830A3


def sha256(data):
    return hashlib.sha256(data).digest()


def load_words():
    data = urllib.request.urlopen(WORDS_URL, timeout=30).read()
    if hashlib.sha256(data).hexdigest() != WORDS_SHA256:
        sys.exit("The BIP39 word list has changed")
    return data.decode().split()


def bits(data):
    return "".join(f"{byte:08b}" for byte in data)


def seed_phrase(entropy):
    text = bits(entropy) + bits(sha256(entropy))[: len(entropy) // 4]
    return " ".join(WORDS[int(text[i : i + 11], 2)] for i in range(0, len(text), 11))


def is_seed_phrase(words):
    text = "".join(f"{WORDS.index(word):011b}" for word in words)
    size = len(text) * 32 // 33
    entropy = int(text[:size], 2).to_bytes(size // 8, "big")
    return bits(sha256(entropy)).startswith(text[size:])


def transparent_private_key():
    payload = b"\x80" + random.randbytes(32) + b"\x01"
    number = int.from_bytes(payload + sha256(sha256(payload))[:4], "big")
    key = ""
    while number:
        number, digit = divmod(number, 58)
        key = BASE58[digit] + key
    return key


def bech32(prefix, data, checksum):
    text = bits(data)
    text += "0" * (-len(text) % 5)
    values = [int(text[i : i + 5], 2) for i in range(0, len(text), 5)]
    check = 1
    for value in [ord(c) >> 5 for c in prefix] + [0] + [ord(c) & 31 for c in prefix] + values + [0] * 6:
        top = check >> 25
        check = (check & 0x1FFFFFF) << 5 ^ value
        for i, part in enumerate((0x3B6A57B2, 0x26508E6D, 0x1EA119FA, 0x3D4233DD, 0x2A1462B3)):
            if top >> i & 1:
                check ^= part
    check ^= checksum
    values += [check >> 5 * (5 - i) & 31 for i in range(6)]
    return prefix + "1" + "".join(BECH32[value] for value in values)


def f4jumble(message):
    """ZIP 316, section Jumbling."""
    size = min(64, len(message) // 2)
    rest = len(message) - size

    def xor(a, b):
        return bytes(x ^ y for x, y in zip(a, b))

    def h(i, data):
        return hashlib.blake2b(data, digest_size=size, person=b"UA_F4Jumble_H" + bytes([i, 0, 0])).digest()

    def g(i, data):
        person = b"UA_F4Jumble_G" + bytes([i])
        blocks = (hashlib.blake2b(data, person=person + j.to_bytes(2, "little")).digest() for j in range(rest // 64 + 1))
        return b"".join(blocks)[:rest]

    a, b = message[:size], message[size:]
    x = xor(b, g(0, a))
    y = xor(a, h(0, x))
    d = xor(x, g(1, y))
    return xor(y, h(1, d)) + d


def unified_key(prefix, sapling_size, orchard_size):
    items = b"".join(bytes([kind, size]) + random.randbytes(size) for kind, size in ((2, sapling_size), (3, orchard_size)))
    return bech32(prefix, f4jumble(items + prefix.encode().ljust(16, b"\0")), BECH32M_CHECKSUM)


def sapling_key(prefix):
    return bech32(prefix, random.randbytes(169), BECH32_CHECKSUM)


# Kind: the name a developer would give the value, and how to make one.
KINDS = {
    "seed phrase, 12 words": ("WALLET_SEED", lambda: seed_phrase(random.randbytes(16))),
    "seed phrase, 24 words": ("MNEMONIC", lambda: seed_phrase(random.randbytes(32))),
    "Sapling spending key": ("SPENDING_KEY", lambda: sapling_key("secret-extended-key-main")),
    "transparent private key": ("PRIVATE_KEY", transparent_private_key),
    "unified full viewing key": ("VIEWING_KEY", lambda: unified_key("uview", 128, 96)),
    "unified incoming viewing key": ("INCOMING_VIEWING_KEY", lambda: unified_key("uivk", 64, 64)),
    "Sapling viewing key": ("SAPLING_VIEWING_KEY", lambda: sapling_key("zxviews")),
}


def camel(name):
    first, *others = name.split("_")
    return first.lower() + "".join(word.title() for word in others)


FILES = {
    "env": (".env", lambda name, value: f"NODE_ENV=production\n{name}={value}\nPORT=8080\n"),
    "env-quoted": (".env", lambda name, value: f'PORT=8080\n{name}="{value}"\n'),
    "js": (".js", lambda name, value: f'const {camel(name)} = "{value}";\nmodule.exports = {{ {camel(name)} }};\n'),
    "python": (".py", lambda name, value: f"import os\n\n{name.lower()} = '{value}'\n"),
    "json": (".json", lambda name, value: json.dumps({"network": "main", camel(name): value}, indent=2) + "\n"),
    "yaml": (".yml", lambda name, value: f"network: main\n{name.lower()}: {value}\n"),
    "readme": (".md", lambda name, value: f"# Restore\n\nOpen the wallet and paste this:\n\n    {value}\n"),
    "shell": (".sh", lambda name, value: f"#!/bin/sh\nset -e\n./restore-wallet.sh '{value}'\n"),
}


def broken(kind, secret):
    """The same secret with one word or character changed, so its checksum is wrong."""
    while "phrase" in kind:
        words = secret.split()
        words[random.randrange(len(words))] = random.choice(WORDS)
        if not is_seed_phrase(words):
            return " ".join(words)
    alphabet = BASE58 if "transparent" in kind else BECH32
    while True:
        at = random.randrange(len(secret) // 2, len(secret))
        other = random.choice(alphabet)
        if other != secret[at]:
            return secret[:at] + other + secret[at + 1 :]


def generate(root):
    """Writes one secret per file and returns the paths by group and kind."""
    paths = {}

    def write(group, kind, file, name, secret):
        suffix, content = FILES[file]
        path = root / group / kind.replace(",", "").replace(" ", "-") / file / f"config{suffix}"
        path.parent.mkdir(parents=True)
        path.write_text(content(name, secret))
        paths.setdefault(group, {}).setdefault(kind, []).append(path)

    for kind, (name, make) in KINDS.items():
        for file in FILES:
            secret = make()
            write("valid", kind, file, name, secret)
            write("broken", kind, file, name, broken(kind, secret))
    for file in ("env-quoted", "js", "python", "json"):
        entropy = random.randbytes(32)
        write("hidden", "seed phrase in base64", file, "WALLET_SEED", base64.b64encode(seed_phrase(entropy).encode()).decode())
        write("hidden", "seed entropy in hex", file, "WALLET_SEED", entropy.hex())
        key = sapling_key("secret-extended-key-main")
        split = "\n" if file == "json" else '" + "'
        write("hidden", "spending key in two strings", file, "SPENDING_KEY", key[:150] + split + key[150:])
    return paths


def found_by_keyguard(binary, root):
    result = subprocess.run([binary, "--json", root], capture_output=True, text=True)
    return {root / finding["path"] for finding in json.loads(result.stdout)}


def found_by_gitleaks(binary, root):
    report = root.with_suffix(".json")
    subprocess.run([binary, "dir", root, "--redact", "--no-banner", "-l", "error", "-f", "json", "-r", report])
    return {Path(finding["File"]) for finding in json.loads(report.read_text())}


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    keyguard, gitleaks = (Path(path).resolve() for path in sys.argv[1:])
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory).resolve()
        for group, kinds in generate(root).items():
            found = [found_by_keyguard(keyguard, root / group), found_by_gitleaks(gitleaks, root / group)]
            kinds["TOTAL"] = [path for paths in kinds.values() for path in paths]
            print(f"\n{group:32}keyguard  gitleaks")
            for kind, paths in kinds.items():
                counts = [f"{len(hits.intersection(paths))}/{len(paths)}" for hits in found]
                print(f"{kind:32}{counts[0]:10}{counts[1]}")


if __name__ == "__main__":
    random.seed(20261219)
    WORDS = load_words()
    main()
