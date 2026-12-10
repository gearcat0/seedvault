import React, { useEffect, useMemo, useState } from 'react'
import { Button, Field, Input, Modal } from '../evm-ui'
import { armor, opensslEncrypt } from '../lib/seedcrypto'
import { buildMarkdown, decryptCommand, KDF_ITERATIONS } from '../lib/markdown'
import { slip39EntryOk } from '../lib/types'
import type { Entry } from '../lib/types'

function passStrength(pass: string): number {
  if (!pass) return 0
  let score = 0
  if (pass.length >= 8) score++
  if (pass.length >= 12) score++
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^a-zA-Z0-9]/].filter((r) => r.test(pass)).length
  if (classes >= 3) score++
  if (pass.length >= 16 && classes >= 3) score++
  return score // 0..4
}

const STRENGTH_COLORS = ['var(--evm-danger)', 'var(--evm-danger)', 'var(--evm-warning)', 'var(--evm-success)', 'var(--evm-accent)']
const STRENGTH_LABELS = ['', 'weak', 'fair', 'strong', 'very strong']

export function ExportModal({ open, entries, copiedKey, onCopy, onClose }: {
  open: boolean
  entries: Entry[]
  copiedKey: string | null
  onCopy: (key: string, text: string) => void
  onClose: () => void
}) {
  const [title, setTitle] = useState('')
  const [pass, setPass] = useState('')
  const [pass2, setPass2] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<string | null>(null)
  const [osslVersion, setOsslVersion] = useState<string | null>(null)

  useEffect(() => {
    if (open) window.seedvault?.opensslVersion().then(setOsslVersion).catch(() => {})
  }, [open])

  const preview = useMemo(() => (open ? buildMarkdown(entries) : ''), [open, entries])

  const invalidEntries = entries.filter((e) =>
    (e.kind === 'seed' && !e.validation?.ok) || (e.kind === 'xpub' && !e.xpubInfo?.ok) ||
    (e.kind === 'slip39' && !slip39EntryOk(e)))
  const blocked = entries.length === 0 || invalidEntries.length > 0
  const blockedMsg = entries.length === 0
    ? 'Nothing to export yet — add at least one seed phrase, xpub or text section.'
    : 'Cannot export: ' + invalidEntries.length + ' entr' + (invalidEntries.length > 1 ? 'ies are' : 'y is') +
      ' not valid yet (' + invalidEntries.map((e) => '"' + (e.label || 'Untitled') + '"').join(', ') + '). Fix or delete before encrypting.'

  const strength = passStrength(pass)
  const passOk = pass.length >= 8 && pass === pass2
  const decryptCmd = decryptCommand('seeds.md.enc')

  const doEncrypt = async () => {
    setBusy(true)
    setDone(null)
    try {
      const ct = await opensslEncrypt(buildMarkdown(entries), pass, KDF_ITERATIONS)
      if (!window.seedvault) throw new Error('save bridge unavailable')
      // Pick the destination first so the comment header names the real file.
      const choice = await window.seedvault.chooseSavePath()
      if (choice.canceled || !choice.name) { setBusy(false); return }
      const d = new Date()
      const p = (n: number) => String(n).padStart(2, '0')
      const stamp = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
      const comments: string[] = []
      if (title.trim()) comments.push(title.trim())
      comments.push(`Generated ${stamp}`)
      comments.push(`To decrypt run: ${decryptCommand(choice.name)}`)
      if (osslVersion) comments.push(`OpenSSL version at creation: ${osslVersion}`)
      const armored = armor(ct, comments)
      const bytes = new TextEncoder().encode(armored)
      const res = await window.seedvault.saveEncrypted(bytes)
      setBusy(false)
      if (res.canceled) return
      setDone(`Encrypted ✓ — saved to ${res.path} (${bytes.length} bytes). Keep the passphrase in your head — without it the file is unreadable.`)
    } catch (err: any) {
      setBusy(false)
      setDone('Encryption failed: ' + (err?.message || String(err)))
    }
  }

  return (
    <Modal
      open={open}
      title="Encrypt & export"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!passOk || blocked || busy} onClick={doEncrypt}>
            {busy ? 'Encrypting…' : 'Encrypt & save seeds.md.enc'}
          </Button>
        </>
      }
    >
      <div className="sv-export-body">
        {blocked && <div className="sv-banner sv-banner--danger">{blockedMsg}</div>}

        <div className="sv-stack-6">
          <div className="sv-preview-head">
            <span className="evm-field-label">
              Plaintext preview — <span style={{ fontFamily: 'var(--evm-font-mono)' }}>seeds.md</span>
            </span>
            <span className="sv-preview-size">{preview.length} chars</span>
          </div>
          <pre className="sv-preview">{preview}</pre>
        </div>

        <Field
          label={<>Envelope title <span className="sv-label-optional">(optional — stored in plaintext)</span></>}
          hint="Written as a comment at the top of the encrypted file, so anyone holding the file can read it without the passphrase. Use it to say what/whose this envelope is — never put secrets here."
        >
          <Input
            value={title}
            onChange={(ev) => { setTitle(ev.target.value); setDone(null) }}
            placeholder="e.g. Family seed-phrase backup — copy 1 of 2, bank vault"
            spellCheck={false}
          />
        </Field>

        <div className="sv-pass-row">
          <Field label="Encryption passphrase">
            <Input
              mono
              type="password"
              value={pass}
              onChange={(ev) => { setPass(ev.target.value); setDone(null) }}
              placeholder="min 8 characters"
            />
          </Field>
          <Field label="Repeat passphrase">
            <Input
              mono
              type="password"
              invalid={!!pass2 && pass2 !== pass}
              value={pass2}
              onChange={(ev) => { setPass2(ev.target.value); setDone(null) }}
              placeholder="type it again"
            />
          </Field>
        </div>

        <div className="sv-strength-row">
          <div className="sv-strength-segs">
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="sv-strength-seg"
                style={{ background: strength >= i ? STRENGTH_COLORS[strength] : 'var(--evm-surface-3)' }}
              />
            ))}
          </div>
          <span className="sv-strength-label" style={{ color: STRENGTH_COLORS[strength] }}>
            {pass ? (pass.length < 8 ? 'too short' : STRENGTH_LABELS[strength]) : ''}
          </span>
        </div>

        <div className="sv-stack-6">
          <span className="evm-field-label">To decrypt later — any machine with OpenSSL</span>
          <div className="sv-cmd-row">
            <code className="sv-cmd">{decryptCmd}</code>
            <Button variant="ghost" size="sm" onClick={() => onCopy('cmd', decryptCmd)}>
              {copiedKey === 'cmd' ? '✓ copied' : 'copy'}
            </Button>
          </div>
          <span className="evm-field-hint">
            Encryption is AES-256-CBC with PBKDF2 ({KDF_ITERATIONS} iterations, SHA-256) — the output
            of <span className="sv-cmd-hint-mono">openssl enc -aes-256-cbc -pbkdf2 -iter {KDF_ITERATIONS} -salt -a</span>,
            plus a comment header with this command. The file is printable ASCII.
          </span>
        </div>

        {done && (
          <div className={'sv-banner ' + (done.startsWith('Encrypted ✓') ? 'sv-banner--success' : 'sv-banner--danger')}>
            {done}
          </div>
        )}
      </div>
    </Modal>
  )
}
