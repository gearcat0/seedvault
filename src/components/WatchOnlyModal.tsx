import React, { useEffect, useMemo, useState } from 'react'
import { Button, Modal } from '../evm-ui'
import { armor, opensslEncrypt } from '../lib/seedcrypto'
import { decryptCommand, KDF_ITERATIONS } from '../lib/markdown'
import {
  buildWatchOnlyDoc, findSecretInLabels, watchOnlyEncComments, watchOnlyPending,
} from '../lib/watchonly'
import type { Entry } from '../lib/types'
import { PassphraseFields, passphraseUsable } from './PassphraseFields'

const NOT_A_BACKUP = 'These files are NOT a backup. Your seed phrases have not been saved — use “Encrypt & export” for that.'

/** Export labels + extended public keys only. Everything about this dialog
    is built so the result cannot be mistaken for a seed backup. */
export function WatchOnlyModal({ open, entries, onClose }: {
  open: boolean
  entries: Entry[]
  onClose: () => void
}) {
  const [rendered, setRendered] = useState<{ json: string; text: string } | null>(null)
  const [renderError, setRenderError] = useState<string | null>(null)
  const [view, setView] = useState<'text' | 'json'>('text')
  const [ack, setAck] = useState(false)
  const [encrypt, setEncrypt] = useState(false)
  const [pass, setPass] = useState('')
  const [pass2, setPass2] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<{ ok: boolean; msg: string } | null>(null)
  const [osslVersion, setOsslVersion] = useState<string | null>(null)

  const doc = useMemo(() => (open ? buildWatchOnlyDoc(entries) : null), [open, entries])
  const leak = useMemo(() => (open ? findSecretInLabels(entries) : null), [open, entries])
  const pending = open && watchOnlyPending(entries)
  const accountCount = doc ? doc.wallets.reduce((n, w) => n + w.accounts.length, 0) : 0

  // Every opening starts from scratch: nothing ticked, no passphrase kept.
  useEffect(() => {
    if (!open) return
    setAck(false); setEncrypt(false); setPass(''); setPass2(''); setDone(null); setView('text')
    window.seedvault?.opensslVersion().then(setOsslVersion).catch(() => {})
  }, [open])

  // The preview is rendered by the main process — the same code that writes the files.
  useEffect(() => {
    setRendered(null)
    setRenderError(null)
    if (!doc || !doc.wallets.length || leak) return
    if (!window.seedvault) { setRenderError('save bridge unavailable'); return }
    let stale = false
    window.seedvault.previewWatchOnly(doc).then(
      (r) => { if (!stale) setRendered(r) },
      (err) => { if (!stale) setRenderError(err?.message || String(err)) },
    )
    return () => { stale = true }
  }, [doc, leak])

  const blockedMsg = !doc ? null
    : leak ? leak
    : pending ? 'Addresses are still being derived — wait a moment.'
    : doc.wallets.length === 0 ? 'Nothing to export yet — no entry has a public key. Add a valid seed phrase or xpub first.'
    : renderError ? 'Cannot build the export: ' + renderError
    : null
  const ready = !!rendered && !blockedMsg
  const canSave = ready && ack && !busy && (!encrypt || passphraseUsable(pass, pass2))

  const doSave = async () => {
    const sv = window.seedvault
    if (!sv || !doc) return
    setBusy(true)
    setDone(null)
    try {
      const choice = await sv.chooseWatchOnlyPath({ encrypted: encrypt })
      if (choice.canceled || !choice.json || !choice.text) return
      let res: { json: string; text: string }
      if (encrypt) {
        const plain = await sv.previewWatchOnly(doc)
        const d = new Date()
        const p = (n: number) => String(n).padStart(2, '0')
        const stamp = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
        const seal = async (plaintext: string, decryptCmd: string) => new TextEncoder().encode(armor(
          await opensslEncrypt(plaintext, pass, KDF_ITERATIONS),
          watchOnlyEncComments({ stamp, decryptCmd, opensslVersion: osslVersion }),
        ))
        res = await sv.saveWatchOnlyEncrypted({
          // the .json is for a program to load, so its command writes a file
          json: await seal(plain.json, decryptCommand(choice.json, KDF_ITERATIONS, choice.json.replace(/\.enc$/i, ''))),
          text: await seal(plain.text, decryptCommand(choice.text)),
        })
      } else {
        res = await sv.saveWatchOnly(doc)
      }
      setDone({ ok: true, msg: `Saved ${encrypt ? 'encrypted ' : ''}watch-only export to ${res.json} and ${res.text}. ${NOT_A_BACKUP}` })
    } catch (err: any) {
      setDone({ ok: false, msg: 'Watch-only export failed: ' + (err?.message || String(err)) })
    } finally {
      setBusy(false)
    }
  }

  const preview = rendered ? rendered[view] : ''

  return (
    <Modal
      open={open}
      title="Export watch-only (not a backup)"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Close</Button>
          <Button variant="secondary" disabled={!canSave} onClick={doSave}>
            {busy ? 'Saving…' : encrypt ? 'Encrypt & save watch-only files' : 'Save watch-only files'}
          </Button>
        </>
      }
    >
      <div className="sv-export-body">
        <div className="sv-banner sv-banner--warning">
          <strong>This is not a backup.</strong> It writes the labels and public keys (xpub / ypub / zpub) only,
          so another program can find the addresses and balances. It contains no seed phrases, passphrases or
          private keys, and can never restore a wallet. To save your seeds, use “Encrypt &amp; export”.
        </div>

        {blockedMsg && <div className="sv-banner sv-banner--danger">{blockedMsg}</div>}

        {ready && (
          <div className="sv-stack-6">
            <div className="sv-preview-head">
              <span className="evm-field-label">
                Preview — {doc!.wallets.length} wallet{doc!.wallets.length === 1 ? '' : 's'}, {accountCount} account{accountCount === 1 ? '' : 's'}
              </span>
              <span className="sv-preview-tabs">
                <Button variant={view === 'text' ? 'secondary' : 'ghost'} size="sm" onClick={() => setView('text')}>.txt</Button>
                <Button variant={view === 'json' ? 'secondary' : 'ghost'} size="sm" onClick={() => setView('json')}>.json</Button>
              </span>
            </div>
            <pre className="sv-preview">{preview}</pre>
            <span className="evm-field-hint">
              One export writes both files: the .json for a program to load, the .txt to read or copy from.
              Notes, address descriptions and text-only sections are never included.
            </span>
          </div>
        )}

        {doc && doc.omitted.length > 0 && (
          <div className="sv-stack-6">
            <span className="evm-field-label">Not included</span>
            <ul className="sv-omitted">
              {doc.omitted.map((o, i) => <li key={i}>{o.label} <span>— {o.reason}</span></li>)}
            </ul>
          </div>
        )}

        <div className="sv-stack-6">
          <label className="sv-check">
            <input type="checkbox" checked={encrypt} onChange={(ev) => { setEncrypt(ev.target.checked); setDone(null) }} />
            <span>Encrypt these files with a passphrase</span>
          </label>
          <span className="evm-field-hint">
            {encrypt
              ? 'Same OpenSSL format as the seed backup, saved as .json.enc and .txt.enc; each file’s header says it is watch-only and gives its decrypt command. Use a different passphrase from your seed backup — this one will be typed on an online machine.'
              : 'Unencrypted, anyone holding these files can see every address and balance of these wallets (but cannot move anything).'}
          </span>
        </div>

        {encrypt && (
          <PassphraseFields
            pass={pass}
            pass2={pass2}
            onPass={(v) => { setPass(v); setDone(null) }}
            onPass2={(v) => { setPass2(v); setDone(null) }}
          />
        )}

        <label className="sv-check sv-check--ack">
          <input type="checkbox" checked={ack} onChange={(ev) => setAck(ev.target.checked)} />
          <span>I understand these files are not a backup and cannot restore any wallet.</span>
        </label>

        {done && (
          <div className={'sv-banner ' + (done.ok ? 'sv-banner--warning' : 'sv-banner--danger')}>{done.msg}</div>
        )}
      </div>
    </Modal>
  )
}
