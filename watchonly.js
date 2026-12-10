// Watch-only export: validation and file rendering, done in the main process.
//
// The renderer never hands main free-form plaintext. It sends a small
// structured document (labels + extended PUBLIC keys + Solana addresses);
// this module checks every field against a strict schema and renders the
// .json and .txt files itself. Plain CommonJS with no electron import, so the
// tests load it directly.

const MARKER = 'WATCH-ONLY EXPORT -- NOT A BACKUP'
/** First comment line of an encrypted watch-only file (readable without the passphrase). */
const ENC_MARKER = MARKER + ' -- public keys only, cannot restore a wallet'

const WARNING_LINES = [
  MARKER,
  '',
  'This file holds PUBLIC keys and addresses only. It CANNOT restore a wallet',
  'and CANNOT spend funds. It contains NO seed phrases, NO passphrases and NO',
  'private keys.',
  '',
  'Your backup is the encrypted file made with "Encrypt & export" in Seed Vault',
  '(seeds.md.enc). If this is the only file you saved, your seeds are NOT saved.',
  '',
  'Privacy: anyone holding this file can see every address and balance of these',
  'wallets, but cannot move anything.',
]

// Mirrors CHAINS in src/lib/seedcrypto.ts (ASCII names); a test keeps them in sync.
const CHAIN_NAMES = {
  'btc-segwit': 'Bitcoin -- Native SegWit (BIP84)',
  'btc-nested': 'Bitcoin -- Nested SegWit / P2SH (BIP49)',
  'btc-legacy': 'Bitcoin -- Legacy (BIP44)',
  eth: 'Ethereum (BIP44)',
  sol: 'Solana (BIP44 / ed25519)',
  tron: 'Tron (BIP44)',
}

const SOURCES = {
  seed: 'BIP39 seed phrase',
  slip39: 'SLIP39 (Shamir) backup',
  xpub: 'pasted extended public key',
}

const MAX_WALLETS = 500
const MAX_ACCOUNTS = 20
const MAX_ADDRESSES = 50
const MAX_TEXT = 200

const B58 = '[1-9A-HJ-NP-Za-km-z]'
// A BIP32 extended key is 78 bytes + 4 checksum = 111 base58 characters, and
// the xpub/ypub/zpub prefix is fixed by the PUBLIC version bytes -- an
// extended private key (xprv/yprv/zprv) can never match.
const KEY_RE = new RegExp('^[xyz]pub' + B58 + '{107}$')
// A Solana address is a 32-byte public key (32-44 base58 characters); a
// Solana private key (64-byte keypair) is 87-88 and can never match.
const SOL_ADDRESS_RE = new RegExp('^' + B58 + '{32,44}$')
const PATH_RE = /^m(\/\d{1,10}'?){1,6}$/
const TEXT_RE = /^[\x20-\x7e]*$/

const fail = (msg) => { throw new Error('watch-only export refused: ' + msg) }

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) &&
  Object.getPrototypeOf(v) === Object.prototype

function onlyKeys(obj, allowed, where) {
  if (!isPlainObject(obj)) fail(where + ' is not an object')
  for (const k of Object.keys(obj)) if (!allowed.includes(k)) fail(where + ' has unexpected field "' + k + '"')
}

function text(v, where) {
  if (typeof v !== 'string') fail(where + ' is not text')
  if (v.length > MAX_TEXT) fail(where + ' is longer than ' + MAX_TEXT + ' characters')
  if (!TEXT_RE.test(v)) fail(where + ' is not single-line printable ASCII')
  return v
}

function list(v, max, where) {
  if (!Array.isArray(v)) fail(where + ' is not a list')
  if (v.length > max) fail(where + ' has more than ' + max + ' items')
  return v
}

/** Check a renderer-supplied document and return a clean copy holding only
    the validated fields. Throws on anything unexpected. */
function validateWatchOnlyDoc(doc) {
  onlyKeys(doc, ['wallets', 'omitted'], 'document')
  const wallets = list(doc.wallets, MAX_WALLETS, 'wallets').map((w, i) => {
    const where = 'wallet ' + (i + 1)
    onlyKeys(w, ['label', 'source', 'accounts'], where)
    if (!Object.hasOwn(SOURCES, w.source)) fail(where + ' has an unknown source')
    const accounts = list(w.accounts, MAX_ACCOUNTS, where + ' accounts').map((a, j) => {
      const at = where + ' account ' + (j + 1)
      if (!isPlainObject(a)) fail(at + ' is not an object')
      if (typeof a.chain !== 'string' || !Object.hasOwn(CHAIN_NAMES, a.chain)) fail(at + ' has an unknown chain')
      if (a.chain === 'sol') {
        onlyKeys(a, ['chain', 'addresses'], at)
        const addresses = list(a.addresses, MAX_ADDRESSES, at + ' addresses').map((ad, k) => {
          const aw = at + ' address ' + (k + 1)
          onlyKeys(ad, ['path', 'address'], aw)
          if (typeof ad.path !== 'string' || !PATH_RE.test(ad.path)) fail(aw + ' has a malformed path')
          if (typeof ad.address !== 'string' || !SOL_ADDRESS_RE.test(ad.address)) fail(aw + ' is not a Solana address')
          return { path: ad.path, address: ad.address }
        })
        if (!addresses.length) fail(at + ' has no addresses')
        return { chain: a.chain, addresses }
      }
      onlyKeys(a, ['chain', 'path', 'key'], at)
      if (a.path !== null && (typeof a.path !== 'string' || !PATH_RE.test(a.path))) fail(at + ' has a malformed path')
      if (typeof a.key !== 'string' || !KEY_RE.test(a.key)) fail(at + ' is not an extended public key (xpub / ypub / zpub)')
      return { chain: a.chain, path: a.path, key: a.key }
    })
    if (!accounts.length) fail(where + ' has no accounts')
    return { label: text(w.label, where + ' label'), source: w.source, accounts }
  })
  if (!wallets.length) fail('there is nothing to export')
  const omitted = list(doc.omitted === undefined ? [] : doc.omitted, MAX_WALLETS, 'omitted').map((o, i) => {
    const where = 'omitted entry ' + (i + 1)
    onlyKeys(o, ['label', 'reason'], where)
    return { label: text(o.label, where + ' label'), reason: text(o.reason, where + ' reason') }
  })
  return { wallets, omitted }
}

const today = () => new Date().toISOString().slice(0, 10)

/** The .json file. `warning` is the first key so it is the first thing seen. */
function renderWatchOnlyJson(doc, generated = today()) {
  const clean = validateWatchOnlyDoc(doc)
  return JSON.stringify({
    warning: MARKER + '. ' + WARNING_LINES.slice(1).filter(Boolean).join(' '),
    format: 'seedvault-watch-only',
    version: 1,
    generated,
    wallets: clean.wallets.map((w) => ({
      label: w.label,
      source: w.source,
      accounts: w.accounts.map((a) => a.chain === 'sol'
        ? { chain: a.chain, name: CHAIN_NAMES[a.chain], addresses: a.addresses }
        : { chain: a.chain, name: CHAIN_NAMES[a.chain], path: a.path, key: a.key }),
    })),
    omitted: clean.omitted,
  }, null, 2) + '\n'
}

/** The .txt file: the warning block, one section per wallet, the warning again. */
function renderWatchOnlyText(doc, generated = today()) {
  const clean = validateWatchOnlyDoc(doc)
  const lines = []
  for (const l of WARNING_LINES) lines.push(l ? '# ' + l : '#')
  lines.push('#')
  lines.push('# Generated ' + generated + ' with Seed Vault (fully offline).')
  lines.push('')
  let n = 0
  for (const w of clean.wallets) {
    n++
    lines.push('---')
    lines.push('')
    lines.push('## ' + n + '. ' + (w.label || 'Untitled'))
    lines.push('')
    lines.push('- Source: ' + SOURCES[w.source])
    lines.push('')
    for (const a of w.accounts) {
      if (a.chain === 'sol') {
        lines.push(CHAIN_NAMES[a.chain] + ' -- no extended public key exists; first ' +
          a.addresses.length + ' address' + (a.addresses.length === 1 ? '' : 'es') + ':')
        lines.push('')
        for (const ad of a.addresses) lines.push('    ' + ad.path.padEnd(20) + ' ' + ad.address)
      } else {
        lines.push(CHAIN_NAMES[a.chain] + ' -- ' +
          (a.path ? 'account ' + a.path : 'account path not recorded (pasted key)') + ':')
        lines.push('')
        // on its own line -- the key is long and would wrap
        lines.push('    ' + a.key)
      }
      lines.push('')
    }
  }
  if (clean.omitted.length) {
    lines.push('---')
    lines.push('')
    lines.push('Not included in this file:')
    lines.push('')
    for (const o of clean.omitted) lines.push('- ' + (o.label || 'Untitled') + ' (' + o.reason + ')')
    lines.push('')
  }
  lines.push('---')
  lines.push('')
  lines.push('# END -- ' + MARKER + '. Public keys only; this file cannot restore a wallet.')
  lines.push('')
  return lines.join('\n')
}

/** True when `bytes` is an armored OpenSSL payload whose first line is the
    watch-only marker comment -- the only ciphertext the watch-only save
    path will write, so it cannot produce an unmarked `.enc` file. */
function isMarkedCiphertext(bytes) {
  if (!(bytes instanceof Uint8Array)) return false
  const s = Buffer.from(bytes).toString('latin1')
  if (!s.startsWith('# ' + ENC_MARKER + '\n')) return false
  return /^(#[^\n]*\n)+U2FsdGVk[A-Za-z0-9+/=\n]*$/.test(s)
}

/** The pair of files one export writes, from whatever path the save dialog
    returned: `<base>.json` + `<base>.txt`, with `.enc` appended when encrypted. */
function watchOnlyPaths(chosen, encrypted) {
  const base = chosen.replace(/\.enc$/i, '').replace(/\.(json|txt)$/i, '')
  const ext = encrypted ? '.enc' : ''
  return { json: base + '.json' + ext, text: base + '.txt' + ext }
}

module.exports = {
  MARKER, ENC_MARKER, CHAIN_NAMES,
  validateWatchOnlyDoc, renderWatchOnlyJson, renderWatchOnlyText, isMarkedCiphertext, watchOnlyPaths,
}
