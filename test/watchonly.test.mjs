// Watch-only export: the renderer-side document builder (bundled) and the
// main-process validator/renderer (plain CommonJS, loaded directly).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  mnemonicToSeed, deriveAddresses, deriveFromXpub, validateMnemonic, validateXpub,
  opensslEncrypt, opensslDecrypt, armor, dearmor, asciify, CHAINS,
} from '../dist/test/seedcrypto.mjs'
import { decryptCommand } from '../dist/test/markdown.mjs'
import {
  buildWatchOnlyDoc, findSecretInLabels, watchOnlyPending, watchOnlyEncComments, WATCH_ONLY_ENC_MARKER,
} from '../dist/test/watchonly.mjs'
import watchonly from '../watchonly.js'

const {
  MARKER, ENC_MARKER, CHAIN_NAMES,
  validateWatchOnlyDoc, renderWatchOnlyJson, renderWatchOnlyText, isMarkedCiphertext, watchOnlyPaths,
} = watchonly

const VECTOR = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const ZPUB = 'zpub6rFR7y4Q2AijBEqTUquhVz398htDFrtymD9xYYfG1m4wAcvPhXNfE3EfH1r1ADqtfSdVCToUG868RvUUkgDKf31mGDtKsAYz2oz2AGutZYs'
const PASSPHRASE = 'hunter2-secret-pass'
const NOTE = 'the metal plate is behind the boiler'
const DESC = 'exchange deposit address'

const base = { mnemonic: '', passphrase: '', xpub: '', xpubInfo: null, note: '', validation: null,
  slip39Shares: [], slip39: null, derivations: [] }
const deriv = async (seed, chain, id) => ({
  id, chain, count: '2', deriving: false, descs: { 0: DESC }, ...(await deriveAddresses(seed, chain, 2)),
})

/** A seed with every chain, a pasted zpub, a text section, and a broken seed. */
async function fixture() {
  const seed = mnemonicToSeed(VECTOR, PASSPHRASE)
  const plain = mnemonicToSeed(VECTOR, '')
  const chains = Object.keys(CHAINS)
  return [
    { ...base, id: 1, kind: 'seed', label: 'Cold storage — main', mnemonic: VECTOR, passphrase: PASSPHRASE,
      note: NOTE, validation: validateMnemonic(VECTOR),
      derivations: await Promise.all(chains.map((c, i) => deriv(seed, c, 'd' + i))) },
    { ...base, id: 2, kind: 'xpub', label: 'Ledger watch', xpub: '  ' + ZPUB + '\n', xpubInfo: validateXpub(ZPUB),
      note: NOTE,
      derivations: [{ id: 'x1', chain: 'btc-segwit', count: '2', deriving: false, descs: {},
        ...(await deriveFromXpub(ZPUB, 'btc-segwit', 2)) }] },
    { ...base, id: 3, kind: 'note', label: '2FA codes', note: 'code1 code2' },
    { ...base, id: 4, kind: 'seed', label: 'Typo seed', mnemonic: 'abandon abandon',
      validation: validateMnemonic('abandon abandon'), derivations: [] },
    { ...base, id: 5, kind: 'seed', label: 'No passphrase', mnemonic: VECTOR, validation: validateMnemonic(VECTOR),
      derivations: [await deriv(plain, 'btc-segwit', 'p1')] },
  ]
}

const secretsOf = (entries) => {
  const out = [PASSPHRASE, NOTE, DESC, 'code1 code2', 'abandon abandon']
  for (const e of entries) for (const d of e.derivations) for (const a of d.addresses ?? []) if (a.priv) out.push(a.priv)
  return out
}

test('document holds labels and public keys only, with omissions explained', async () => {
  const entries = await fixture()
  const doc = buildWatchOnlyDoc(entries)

  assert.deepEqual(doc.wallets.map((w) => [w.label, w.source]), [
    ['Cold storage -- main', 'seed'], ['Ledger watch', 'xpub'], ['No passphrase', 'seed'],
  ])
  assert.deepEqual(doc.omitted, [
    { label: '2FA codes', reason: 'text-only section' },
    { label: 'Typo seed', reason: 'seed phrase is not valid' },
  ])

  // one account per derivation section; key prefix follows the chain
  const byChain = Object.fromEntries(doc.wallets[0].accounts.map((a) => [a.chain, a]))
  assert.deepEqual(Object.keys(byChain), Object.keys(CHAINS))
  assert.equal(byChain['btc-segwit'].path, "m/84'/0'/0'")
  assert.match(byChain['btc-segwit'].key, /^zpub/)
  assert.match(byChain['btc-nested'].key, /^ypub/)
  assert.equal(byChain['btc-nested'].path, "m/49'/0'/0'")
  assert.match(byChain['btc-legacy'].key, /^xpub/)
  assert.equal(byChain.eth.path, "m/44'/60'/0'")
  assert.equal(byChain.tron.path, "m/44'/195'/0'")
  // Solana has no xpub: its public addresses are listed instead
  assert.equal(byChain.sol.key, undefined)
  assert.deepEqual(byChain.sol.addresses.map((a) => a.path), ["m/44'/501'/0'/0'", "m/44'/501'/1'/0'"])
  assert.deepEqual(Object.keys(byChain.sol.addresses[0]), ['path', 'address'])

  // a pasted key is exported trimmed, with no claimed path
  assert.deepEqual(doc.wallets[1].accounts, [{ chain: 'btc-segwit', path: null, key: ZPUB }])
  // the BIP84 spec vector's account zpub
  assert.equal(doc.wallets[2].accounts[0].key, ZPUB)
})

test('the exported key alone reproduces the seed-derived addresses', async () => {
  const entries = await fixture()
  const doc = buildWatchOnlyDoc(entries)
  for (const a of doc.wallets[0].accounts) {
    if (a.chain === 'sol') continue
    const want = entries[0].derivations.find((d) => d.chain === a.chain).addresses.map((x) => x.address)
    const got = (await deriveFromXpub(a.key, a.chain, 2)).addresses.map((x) => x.address)
    assert.deepEqual(got, want, a.chain)
  }
})

test('rendered files open with the warning and contain nothing secret', async () => {
  const entries = await fixture()
  const doc = buildWatchOnlyDoc(entries)
  const json = renderWatchOnlyJson(doc, '2026-12-10')
  const text = renderWatchOnlyText(doc, '2026-12-10')

  assert.ok(text.startsWith('# ' + MARKER + '\n'))
  assert.match(text, /\n# END -- WATCH-ONLY EXPORT -- NOT A BACKUP\. Public keys only; this file cannot restore a wallet\.\n$/)
  assert.match(text, /If this is the only file you saved, your seeds are NOT saved\./)
  assert.ok(json.startsWith('{\n  "warning": "' + MARKER + '. This file holds PUBLIC keys'))

  const parsed = JSON.parse(json)
  assert.deepEqual(Object.keys(parsed), ['warning', 'format', 'version', 'generated', 'wallets', 'omitted'])
  assert.equal(parsed.format, 'seedvault-watch-only')
  assert.equal(parsed.version, 1)
  assert.equal(parsed.generated, '2026-12-10')
  assert.deepEqual(parsed.wallets[2].accounts, [{
    chain: 'btc-segwit', name: 'Bitcoin -- Native SegWit (BIP84)', path: "m/84'/0'/0'", key: ZPUB,
  }])

  assert.match(text, /## 1\. Cold storage -- main\n\n- Source: BIP39 seed phrase\n/)
  assert.ok(text.includes("Bitcoin -- Native SegWit (BIP84) -- account m/84'/0'/0':\n\n    " + ZPUB + '\n'))
  assert.ok(text.includes('Bitcoin -- Native SegWit (BIP84) -- account path not recorded (pasted key):\n\n    ' + ZPUB + '\n'))
  assert.match(text, /Solana \(BIP44 \/ ed25519\) -- no extended public key exists; first 2 addresses:/)
  assert.match(text, /Not included in this file:\n\n- 2FA codes \(text-only section\)\n- Typo seed \(seed phrase is not valid\)\n/)

  for (const out of [json, text]) {
    for (const ch of out) assert.ok(ch === '\n' || (ch >= ' ' && ch <= '~'), 'non-printable-ASCII in output: ' + ch)
    for (const s of secretsOf(entries)) assert.ok(!out.includes(s), 'secret leaked: ' + s)
    assert.doesNotMatch(out, /[xyz]prv/)
    assert.doesNotMatch(out, /abandon|private key:|passphrase: /i)
  }
})

test('chain names match the app and every chain has one', () => {
  for (const [key, c] of Object.entries(CHAINS)) assert.equal(CHAIN_NAMES[key], asciify(c.name), key)
  assert.deepEqual(Object.keys(CHAIN_NAMES), Object.keys(CHAINS))
})

test('validator rejects anything that is not a label, public key or address', async () => {
  const entries = await fixture()
  const good = () => structuredClone(buildWatchOnlyDoc(entries))
  const bad = (mutate, pattern) => {
    const doc = good()
    mutate(doc)
    assert.throws(() => validateWatchOnlyDoc(doc), pattern)
    assert.throws(() => renderWatchOnlyText(doc), pattern)
    assert.throws(() => renderWatchOnlyJson(doc), pattern)
  }
  assert.doesNotThrow(() => validateWatchOnlyDoc(good()))

  const seed = mnemonicToSeed(VECTOR, '')
  const { HDKey } = await import('@scure/bip32')
  const xprv = HDKey.fromMasterSeed(seed).derive("m/44'/0'/0'").privateExtendedKey
  const zprv = HDKey.fromMasterSeed(seed, { private: 0x04b2430c, public: 0x04b24746 }).derive("m/84'/0'/0'").privateExtendedKey
  assert.match(zprv, /^zprv/)
  bad((d) => { d.wallets[0].accounts[0].key = xprv }, /not an extended public key/)
  bad((d) => { d.wallets[0].accounts[0].key = zprv }, /not an extended public key/)
  bad((d) => { d.wallets[0].accounts[0].key = ZPUB + ' ' + VECTOR }, /not an extended public key/)
  bad((d) => { d.wallets[0].accounts[0].key = ZPUB.slice(0, -1) }, /not an extended public key/)

  // a Solana keypair (private) in an address slot
  const solPriv = entries[0].derivations.find((x) => x.chain === 'sol').addresses[0].priv
  const sol = (d) => d.wallets[0].accounts.find((a) => a.chain === 'sol')
  bad((d) => { sol(d).addresses[0].address = solPriv }, /not a Solana address/)
  bad((d) => { sol(d).addresses[0].priv = solPriv }, /unexpected field "priv"/)
  bad((d) => { sol(d).key = ZPUB }, /unexpected field "key"/)

  // no extra fields anywhere, no free text beyond a single-line label
  bad((d) => { d.wallets[0].mnemonic = VECTOR }, /unexpected field "mnemonic"/)
  bad((d) => { d.wallets[0].accounts[0].note = NOTE }, /unexpected field "note"/)
  bad((d) => { d.warning = 'this is your backup' }, /unexpected field "warning"/)
  bad((d) => { d.wallets[0].label = 'a\nb' }, /single-line printable ASCII/)
  bad((d) => { d.wallets[0].label = 'café' }, /single-line printable ASCII/)
  bad((d) => { d.wallets[0].label = 'x'.repeat(201) }, /longer than 200/)
  bad((d) => { d.omitted[0].reason = 'a\nb' }, /single-line printable ASCII/)
  bad((d) => { d.wallets[0].source = 'backup' }, /unknown source/)
  bad((d) => { d.wallets[0].accounts[0].chain = 'doge' }, /unknown chain/)
  bad((d) => { d.wallets[0].accounts[0].chain = 'constructor' }, /unknown chain/)
  bad((d) => { d.wallets[0].accounts[0].path = 'm/84h; rm -rf' }, /malformed path/)
  bad((d) => { d.wallets[0].accounts = [] }, /no accounts/)
  bad((d) => { d.wallets = [] }, /nothing to export/)
  bad((d) => { d.wallets = Array(501).fill(d.wallets[0]) }, /more than 500/)
  assert.throws(() => validateWatchOnlyDoc(null), /not an object/)
  assert.throws(() => validateWatchOnlyDoc('# Seed phrase backup'), /not an object/)
})

test('labels are cleaned, and secrets pasted into a label block the export', async () => {
  const entries = await fixture()
  assert.equal(findSecretInLabels(entries), null)
  assert.equal(watchOnlyPending(entries), false)

  const withLabel = (label) => entries.map((e) => (e.id === 2 ? { ...e, label } : e))
  // part of another entry's seed phrase, in any case / spacing
  assert.match(findSecretInLabels(withLabel('backup: Abandon  abandon abandon ABOUT')), /part of a seed phrase/)
  assert.match(findSecretInLabels(withLabel('pw ' + PASSPHRASE)), /passphrase or private key/)
  const wif = entries[0].derivations[0].addresses[0].priv
  assert.match(findSecretInLabels(withLabel(wif)), /passphrase or private key/)
  // three words is not a run; an address is not a secret
  assert.equal(findSecretInLabels(withLabel('abandon abandon about')), null)
  assert.equal(findSecretInLabels(withLabel(entries[0].derivations[0].addresses[0].address)), null)

  const doc = buildWatchOnlyDoc(withLabel('  tab\there\nnewline — café ' + 'x'.repeat(300)))
  assert.match(doc.wallets[1].label, /^tab here newline -- caf\\u00e9 x+$/)
  assert.equal(doc.wallets[1].label.length, 200)
  assert.doesNotThrow(() => validateWatchOnlyDoc(doc))

  const deriving = entries.map((e) => (e.id === 5 ? { ...e, derivations: [{ ...e.derivations[0], deriving: true }] } : e))
  assert.equal(watchOnlyPending(deriving), true)
})

test('entries with nothing public yet are omitted, not exported empty', async () => {
  const entries = await fixture()
  const pending = [{ ...entries[4], derivations: [{ ...entries[4].derivations[0], addresses: null, xpub: null }] }]
  const doc = buildWatchOnlyDoc(pending)
  assert.deepEqual(doc, { wallets: [], omitted: [{ label: 'No passphrase', reason: 'no public keys derived yet' }] })
  assert.throws(() => renderWatchOnlyText(doc), /nothing to export/)

  const slip = { ...base, id: 9, kind: 'slip39', label: 'Shamir', slip39Shares: ['x'],
    slip39: { shares: [{ ok: true, words: ['a'] }], status: { complete: false } }, derivations: [] }
  assert.deepEqual(buildWatchOnlyDoc([slip]).omitted,
    [{ label: 'Shamir', reason: 'not enough SLIP39 shares here to derive public keys' }])
})

test('encrypted variant: marked header, decrypts to the exact plaintext, main accepts only marked ciphertext', async () => {
  assert.equal(WATCH_ONLY_ENC_MARKER, ENC_MARKER)
  const entries = await fixture()
  const doc = buildWatchOnlyDoc(entries)
  const pass = 'a different passphrase'
  const dir = mkdtempSync(join(tmpdir(), 'seedvault-watch-'))
  try {
    for (const [name, plaintext, cmd] of [
      ['w.json.enc', renderWatchOnlyJson(doc), decryptCommand('w.json.enc', 100000, 'w.json')],
      ['w.txt.enc', renderWatchOnlyText(doc), decryptCommand('w.txt.enc')],
    ]) {
      const ct = await opensslEncrypt(plaintext, pass, 100000)
      const armored = armor(ct, watchOnlyEncComments({ stamp: '2026-12-10 12:00:00', decryptCmd: cmd, opensslVersion: 'OpenSSL 3' }))
      const bytes = new TextEncoder().encode(armored)

      // readable without the passphrase: what this is, and how to open it
      assert.ok(armored.startsWith('# ' + ENC_MARKER + '\n# Generated 2026-12-10 12:00:00\n# To decrypt run: openssl enc -d'))
      assert.equal(isMarkedCiphertext(bytes), true)

      assert.equal(await opensslDecrypt(dearmor(armored), pass, 100000), plaintext)
      const file = join(dir, name)
      writeFileSync(file, armored)
      const cli = execFileSync('openssl', [
        'enc', '-d', '-aes-256-cbc', '-pbkdf2', '-iter', '100000', '-a', '-in', file, '-pass', 'pass:' + pass,
      ]).toString()
      assert.equal(cli, plaintext)

      // the same ciphertext without the marker (i.e. shaped like a seed backup) is refused
      const unmarked = new TextEncoder().encode(armor(ct, ['Generated 2026-12-10 12:00:00']))
      assert.equal(isMarkedCiphertext(unmarked), false)
      assert.equal(isMarkedCiphertext(new TextEncoder().encode(armor(ct, []))), false)
      // marker followed by plaintext is not ciphertext
      assert.equal(isMarkedCiphertext(new TextEncoder().encode('# ' + ENC_MARKER + '\n' + plaintext)), false)
      assert.equal(isMarkedCiphertext(new TextEncoder().encode('# ' + ENC_MARKER + '\nU2FsdGVk\n' + VECTOR + '\n')), false)
      assert.equal(isMarkedCiphertext(armored), false) // bytes only
    }
    assert.equal(decryptCommand('w.json.enc', 100000, 'w.json'),
      'openssl enc -d -aes-256-cbc -pbkdf2 -iter 100000 -a -in w.json.enc -out w.json')
    assert.equal(decryptCommand('my watch.json.enc', 100000, 'my watch.json'),
      "openssl enc -d -aes-256-cbc -pbkdf2 -iter 100000 -a -in 'my watch.json.enc' -out 'my watch.json'")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('one export always writes the .json/.txt pair, never a bare .enc for plaintext', () => {
  assert.deepEqual(watchOnlyPaths('/d/watch-only-NOT-A-BACKUP.json', false),
    { json: '/d/watch-only-NOT-A-BACKUP.json', text: '/d/watch-only-NOT-A-BACKUP.txt' })
  assert.deepEqual(watchOnlyPaths('/d/mine.txt', false), { json: '/d/mine.json', text: '/d/mine.txt' })
  assert.deepEqual(watchOnlyPaths('/d/mine', false), { json: '/d/mine.json', text: '/d/mine.txt' })
  assert.deepEqual(watchOnlyPaths('/d/seeds.md.enc', false), { json: '/d/seeds.md.json', text: '/d/seeds.md.txt' })
  assert.deepEqual(watchOnlyPaths('/d/mine.json.enc', true), { json: '/d/mine.json.enc', text: '/d/mine.txt.enc' })
  assert.deepEqual(watchOnlyPaths('/d/mine.TXT.ENC', true), { json: '/d/mine.json.enc', text: '/d/mine.txt.enc' })
  assert.deepEqual(watchOnlyPaths('/d/mine', true), { json: '/d/mine.json.enc', text: '/d/mine.txt.enc' })
})
