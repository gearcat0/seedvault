// Watch-only export, renderer side: reduce the entries to the structured,
// non-secret document that the main process validates and renders
// (see ../../watchonly.js). Nothing here formats a file.
import { asciify, CHAINS, normalizeMnemonic } from './seedcrypto'
import type { ChainKey } from './seedcrypto'
import { slip39EntryOk } from './types'
import type { Entry } from './types'

export type WatchOnlyAccount =
  | { chain: ChainKey; path: string | null; key: string }
  | { chain: 'sol'; addresses: { path: string; address: string }[] }

export interface WatchOnlyDoc {
  wallets: { label: string; source: 'seed' | 'slip39' | 'xpub'; accounts: WatchOnlyAccount[] }[]
  omitted: { label: string; reason: string }[]
}

/** Labels are the only free text in the export: single-line ASCII, capped. */
const cleanLabel = (label: string) =>
  asciify(label || 'Untitled').replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, 200)

/** True while any section of any exportable entry is still deriving. */
export const watchOnlyPending = (entries: Entry[]): boolean =>
  entries.some((e) => e.kind !== 'note' && e.derivations.some((d) => d.deriving))

/** Labels + extended public keys (+ Solana addresses, which have no xpub).
    Never reads mnemonics, shares, passphrases, private keys, notes or
    address descriptions. Entries with nothing public to export are listed
    under `omitted` with the reason. */
export function buildWatchOnlyDoc(entries: Entry[]): WatchOnlyDoc {
  const doc: WatchOnlyDoc = { wallets: [], omitted: [] }
  for (const e of entries) {
    const label = cleanLabel(e.label)
    const omit = (reason: string) => { doc.omitted.push({ label, reason }) }
    if (e.kind === 'note') { omit('text-only section'); continue }
    if (e.kind === 'seed' && !e.validation?.ok) { omit('seed phrase is not valid'); continue }
    if (e.kind === 'xpub' && !e.xpubInfo?.ok) { omit('extended public key is not valid'); continue }
    if (e.kind === 'slip39') {
      if (!slip39EntryOk(e)) { omit('SLIP39 shares are not valid'); continue }
      if (!e.slip39?.status.complete) { omit('not enough SLIP39 shares here to derive public keys'); continue }
    }
    const accounts: WatchOnlyAccount[] = []
    for (const d of e.derivations) {
      if (d.chain === 'sol') {
        if (e.kind === 'xpub' || !d.addresses?.length) continue
        accounts.push({ chain: 'sol', addresses: d.addresses.map((a) => ({ path: a.path, address: a.address })) })
      } else if (e.kind === 'xpub') {
        // the pasted key is the account key; its path is not known
        if (d.addresses?.length) accounts.push({ chain: d.chain, path: null, key: e.xpub.trim() })
      } else if (d.xpub) {
        accounts.push({ chain: d.chain, path: CHAINS[d.chain].accountPath, key: d.xpub })
      }
    }
    if (!accounts.length) { omit('no public keys derived yet'); continue }
    doc.wallets.push({ label, source: e.kind, accounts })
  }
  return doc
}

/** Labels are the one user-typed field that reaches the watch-only file.
    Returns a message naming the first entry whose label contains secret
    material from any entry (a run of mnemonic / share words, a derived
    private key, or a passphrase of 8+ characters), or null if none does. */
export function findSecretInLabels(entries: Entry[]): string | null {
  const RUN = 4
  const runs = new Set<string>()
  const exact: string[] = []
  const addWords = (words: string[]) => {
    for (let i = 0; i + RUN <= words.length; i++) runs.add(words.slice(i, i + RUN).join(' '))
  }
  for (const e of entries) {
    if (e.kind === 'seed') addWords(normalizeMnemonic(e.mnemonic))
    if (e.kind === 'slip39') for (const s of e.slip39Shares) addWords(normalizeMnemonic(s))
    if (e.passphrase && e.passphrase.length >= 8) exact.push(e.passphrase)
    for (const d of e.derivations) for (const a of d.addresses ?? []) if (a.priv) exact.push(a.priv)
  }
  for (const e of entries) {
    const name = '"' + (e.label.length > 40 ? e.label.slice(0, 40) + '...' : e.label) + '"'
    if (exact.some((s) => e.label.includes(s))) {
      return 'The label ' + name + ' contains a passphrase or private key. Labels are written to the watch-only file -- change it first.'
    }
    const words = normalizeMnemonic(e.label)
    for (let i = 0; i + RUN <= words.length; i++) {
      if (runs.has(words.slice(i, i + RUN).join(' '))) {
        return 'The label ' + name + ' contains part of a seed phrase. Labels are written to the watch-only file -- change it first.'
      }
    }
  }
  return null
}

/** First comment line of an encrypted watch-only file -- plaintext, so the
    file says what it is without the passphrase. Must match ENC_MARKER in
    ../../watchonly.js: main refuses ciphertext that does not start with it. */
export const WATCH_ONLY_ENC_MARKER =
  'WATCH-ONLY EXPORT -- NOT A BACKUP -- public keys only, cannot restore a wallet'

/** Comment header for one encrypted watch-only file. */
export function watchOnlyEncComments(opts: {
  stamp: string
  decryptCmd: string
  opensslVersion?: string | null
}): string[] {
  const comments = [WATCH_ONLY_ENC_MARKER, `Generated ${opts.stamp}`, `To decrypt run: ${opts.decryptCmd}`]
  if (opts.opensslVersion) comments.push(`OpenSSL version at creation: ${opts.opensslVersion}`)
  return comments
}
