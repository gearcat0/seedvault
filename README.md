# Seed Vault

[![CI](https://github.com/gearcat0/seedvault/actions/workflows/ci.yml/badge.svg)](https://github.com/gearcat0/seedvault/actions/workflows/ci.yml)
[![codecov](https://codecov.io/gh/gearcat0/seedvault/graph/badge.svg)](https://codecov.io/gh/gearcat0/seedvault)

**Back up every seed phrase you own — quickly, safely, in one place.**

Do you have seed phrases scattered around? A notebook page here, a sticky note
there, a napkin in a drawer, a "temporary" note on a phone you've been meaning
to wipe? Have you been meaning to get organized and clear them off those
devices before something bad happens?

Seed Vault is a small desktop app that does exactly that job, in an afternoon:

- **Paste or type each phrase** and know immediately that it's right — every
  word is checked against the BIP39 wordlist, the checksum is verified, and
  typos get highlighted with the intended word suggested.
- **SLIP39 (Shamir) backups too.** Hold shares of a split seed (e.g. a Trezor
  Shamir backup)? Enter the 20- or 33-word shares you have: each is
  checksum-validated on its own, group/threshold progress is tracked, and once
  a recoverable set is present the master secret is verified the same way.
- **Prove it's the real one.** The app derives the actual Bitcoin, Ethereum,
  Solana and Tron addresses from each phrase so you can compare them with
  your wallet. A match means the backup will recover the right funds.
- **Write down where each one lives** — which device, which wallet, what's on
  it — right next to the phrase, so future-you (or your family) isn't guessing.
- **Encrypt everything into a single file** with a passphrase you choose. The
  output is a standard OpenSSL envelope: printable text you can print, copy
  to a USB stick, e-mail to yourself, or put in a safe — and decrypt on *any*
  computer with one command, no Seed Vault required.
- **Check balances elsewhere, without exposing a seed.** A separate
  watch-only export writes just the labels and public keys (xpub / ypub /
  zpub), so a program on an online machine can find the addresses and balances
  and confirm the seeds were recorded correctly. It is labelled everywhere as
  *not a backup*.
- **Nothing ever leaves your machine.** The app has no network access by
  design and writes nothing to disk except the files you ask for: the
  encrypted backup, and the watch-only export if you use it.

Rest assured that you will always be able to recover your seeds.

<table>
  <tr>
    <td align="center"><b>Before</b> — seeds everywhere, nothing verified</td>
    <td align="center"><b>After</b> — one validated document, one encrypted file</td>
  </tr>
  <tr>
    <td><img src="docs/art/before.svg" alt="A messy pile of notebook pages, sticky notes and a napkin with seed phrases scribbled on them" width="100%"></td>
    <td><img src="docs/art/after.svg" alt="A clean structured seeds.md document next to its encrypted seeds.md.enc file" width="100%"></td>
  </tr>
</table>

## Download

Prebuilt installers for Linux (AppImage, deb), macOS (dmg) and Windows
(installer + portable exe) are attached to each
[GitHub Release](https://github.com/gearcat0/seedvault/releases). From v0.8.0
the macOS build is signed and notarized and the Windows builds are signed;
Windows SmartScreen may still warn until the certificate builds reputation
("More info → Run anyway"). Earlier releases are unsigned. Or build it
yourself — see [Develop](#develop).

## Screenshots

A validated 12-word phrase (a published BIP39 test vector) with its derived
Bitcoin addresses and account zpub, ready to compare against a wallet:

![Validated seed phrase with derived addresses](docs/screenshots/seed-valid.png)

A transcription error caught as you type — the bad word is highlighted, the
wordlist completion is offered, and nothing is derived until the checksum passes:

![Invalid word highlighted with autocomplete suggestion](docs/screenshots/seed-typo.png)

Encrypt & export: plaintext preview of `seeds.md`, a plaintext envelope
title, passphrase strength, and the exact `openssl` command to decrypt later:

![Encrypt and export dialog](docs/screenshots/export.png)


## How it works

Desktop app (Electron) for backing up BIP39 seed phrases and SLIP39 (Shamir)
share sets. Each phrase is validated offline (wordlist + checksum; RS1024 per
share and Shamir recovery for SLIP39), real addresses are derived for
Bitcoin (Native SegWit / Nested-SegWit-P2SH / Legacy), Ethereum, Solana and Tron so you can compare against
your wallet and catch transcription errors, and everything is encrypted into a
single `seeds.md.enc` file that any machine with OpenSSL can decrypt:

```sh
openssl enc -d -aes-256-cbc -pbkdf2 -iter 100000 -a -in seeds.md.enc | more
```

The file is printable ASCII: a `#` comment header carrying an optional
envelope title (plaintext — visible without the passphrase), the generation
timestamp, the decrypt command with the actual file name, and the local
`openssl version` at creation time (OpenSSL skips these lines when
decrypting), followed by the base64-armored ciphertext — safe to print,
paste, or archive anywhere. Entries can be reordered by dragging in the
sidebar; the order becomes the section order in the backup.

The decrypted `seeds.md` is pure 7-bit ASCII: typographic characters (em/en
dashes, smart quotes, ellipses) are transliterated, and any other non-ASCII in
a label/note/passphrase is escaped losslessly as `\uXXXX` (a non-ASCII
passphrase is additionally flagged, since it must be restored as the original
characters). Nothing is dropped.

Each derivation section in the backup also carries every address's
wallet-importable private key (WIF for Bitcoin, hex for Ethereum/Tron,
Phantom-style base58 keypair for Solana) so a single account can be restored
without importing the whole seed, plus the account xpub (zpub for BIP84) for
watch-only balance discovery. Solana has no xpub — SLIP-0010 ed25519 is
hardened-only.

### Watch-only export (not a backup)

Seed Vault never goes online, so it cannot show balances. "Export
watch-only…" writes the non-secret half of your entries so another program
can: for every seed, SLIP39 set and pasted key, the label and the
account-level extended public key of each derivation section (zpub for BIP84,
ypub for BIP49, xpub otherwise) with its account path. Solana has no xpub, so
its derived addresses are listed instead. Seed phrases, shares, passphrases,
private keys, notes, address descriptions and text-only sections are never
included; entries with nothing public to export are listed as "not included".

One export writes two files with the same content,
`watch-only-NOT-A-BACKUP.json` (for a program to load) and
`watch-only-NOT-A-BACKUP.txt` (to read or copy keys from):

```json
{
  "warning": "WATCH-ONLY EXPORT -- NOT A BACKUP. This file holds PUBLIC keys ...",
  "format": "seedvault-watch-only",
  "version": 1,
  "generated": "2026-12-10",
  "wallets": [
    { "label": "Cold storage", "source": "seed", "accounts": [
      { "chain": "btc-segwit", "name": "Bitcoin -- Native SegWit (BIP84)",
        "path": "m/84'/0'/0'", "key": "zpub6r..." },
      { "chain": "sol", "name": "Solana (BIP44 / ed25519)",
        "addresses": [ { "path": "m/44'/501'/0'/0'", "address": "..." } ] } ] }
  ],
  "omitted": [ { "label": "2FA codes", "reason": "text-only section" } ]
}
```

`source` is `seed`, `slip39` or `xpub`; for a pasted key `path` is `null`.

These files cannot restore a wallet, and the app goes out of its way to make
that hard to miss: the dialog and file names say "not a backup", both files
open with a warning, saving requires ticking an acknowledgement, and closing
the app after saving only a watch-only export warns that no backup exists.

The files are unencrypted by default; anyone holding them can see every
address and balance (but cannot move anything). Optionally they can be
encrypted with a passphrase into `.json.enc` / `.txt.enc`, in the same OpenSSL
format as the backup. Their plaintext comment header starts with
`WATCH-ONLY EXPORT -- NOT A BACKUP`, so they cannot pass for a seed backup
even unopened. Use a different passphrase from the backup's, since this one
gets typed on an online machine.

## Guarantees

- **Zero network.** Enforced three ways: `webRequest` deny-all in the main
  process, `connect-src 'none'` CSP in the page, and no remote content anywhere.
- **No temp files.** Entries live in memory only. Files are written only
  through the OS save dialog, and only two kinds exist. The backup: the main
  process refuses to write anything that doesn't start with the OpenSSL
  `Salted__` header. The watch-only export: the renderer cannot supply file
  contents at all; it sends labels and keys, and the main process checks every
  field (extended *public* keys and Solana addresses only, single-line ASCII
  labels) and renders the files itself. Encrypted watch-only files are written
  only if their header carries the watch-only marker.
- **OpenSSL-compatible output.** AES-256-CBC, PBKDF2-HMAC-SHA256, 100000
  iterations, `Salted__` envelope, base64-armored (`-a`) with a comment
  header. The test suite round-trips against the real `openssl` CLI in both
  directions, comments included.
- **Self-testing crypto.** On every launch the renderer re-checks published
  test vectors (BIP39, BIP84/BIP44, SLIP-0010, SLIP39 recovery, keccak/ripemd,
  OpenSSL round-trip, wordlist SHA-256s) and refuses to run if any fail.
- Clipboard copies are cleared after 30 s (unless you copied something else
  since); Chromium spellcheck is disabled; closing with entries warns first.

## Stack

- Electron (sandboxed renderer, context isolation, no node integration)
- React + the `evm-ui` design system (vendored in `src/evm-ui`)
- Audited crypto: `@scure/bip39`, `@scure/bip32`, `@noble/curves`,
  `@noble/hashes`, `@scure/base`; WebCrypto for the OpenSSL envelope

## Develop

```sh
pnpm install
pnpm start             # build renderer + launch (add `--no-sandbox` in containers)
pnpm test              # crypto/markdown suite incl. OpenSSL CLI round-trip
pnpm run test:coverage # same, plus a coverage table and coverage/lcov.info
pnpm exec tsc --noEmit # typecheck
pnpm run dist          # package installers for this OS into release/ (unsigned)
```

Dependencies are managed with [pnpm](https://pnpm.io) (the version is pinned
in `package.json`). `pnpm-workspace.yaml` sets the supply-chain policy:

- **No dependency younger than 7 days.** `minimumReleaseAge: 10080` (minutes)
  applies to direct and transitive dependencies; an update that would need a
  newer version fails instead of installing it. Most malicious releases are
  caught and unpublished within days, so waiting keeps them out.
- **No install scripts.** No dependency is allowed to run code at install
  time.

## Releasing

Pushing a `v*` tag runs `.github/workflows/release.yml`, which builds on
macOS, Linux and Windows and drafts a GitHub Release. Nothing is public until
the draft is published by hand.

**macOS** is signed with a Developer ID and notarized in CI. The workflow's
`release` environment holds the secrets and must require the maintainer's
approval:

| Secret | What |
|---|---|
| `MAC_CSC_LINK` | Developer ID Application certificate, `.p12`, base64 |
| `MAC_CSC_KEY_PASSWORD` | its password |
| `APPLE_API_KEY_P8` | App Store Connect API key, the `.p8` file's contents |
| `APPLE_API_KEY_ID`, `APPLE_API_ISSUER` | that key's ID and issuer ID |

**Windows** is signed on the maintainer's own machine. The Certum certificate
lives in SimplySign's cloud HSM behind a one-time code from the SimplySign
phone app, so it cannot sit in CI. The workflow's Windows job is an unsigned
build check; its files are not attached to the Release.

One-time setup of the signing machine (a Windows VM is fine): Git, Node 24,
pnpm, the GitHub CLI and SimplySign Desktop. `openssl` must be on `PATH`,
because the signing script runs the test suite and two tests call the OpenSSL
CLI; Git for Windows ships one in `C:\Program Files\Git\usr\bin`.
`build.win.signtoolOptions.publisherName` in `package.json` must be the
certificate's subject CN.

**Linux** packages are not signed.

### Cutting a release

1. Bump `version` in `package.json`, merge, then
   `git tag -a vX.Y.Z -m vX.Y.Z && git push origin vX.Y.Z`.
2. Approve the `release` environment. CI signs and notarizes macOS, builds
   Linux, checks that the Mac app passes Gatekeeper, and drafts a Release
   with those installers.
3. On the signing machine, in a fresh clone at the tag after
   `pnpm install --frozen-lockfile`: log in to SimplySign Desktop, set
   `$env:SEEDVAULT_WIN_CERT_SHA1` to the certificate's thumbprint, and run
   `pnpm dist:win:signed`. It builds the installer and the portable `.exe`,
   verifies each one's signature and timestamp, and prints the
   `gh release upload` command.
4. Download the draft's installers and smoke-test them on each OS.
5. Publish the draft.

Running the workflow by hand (Actions → Release → Run workflow) builds and
signs the same way but creates no Release; use it to check signing without
cutting a version.

Layout: `main.js` / `preload.js` (Electron main), `index.html` + `src/`
(renderer; `src/lib/seedcrypto.ts` is all the crypto), `watchonly.js`
(main-process validation and rendering of the watch-only export), `test/`,
`.github/workflows/ci.yml` (typecheck + tests + coverage upload on every push).
