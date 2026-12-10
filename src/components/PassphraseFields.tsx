import React from 'react'
import { Field, Input } from '../evm-ui'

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

/** An encryption passphrase is usable when it is long enough and typed twice. */
export const passphraseUsable = (pass: string, pass2: string) => pass.length >= 8 && pass === pass2

/** Passphrase + repeat inputs with the strength meter; shared by both export modals. */
export function PassphraseFields({ pass, pass2, onPass, onPass2 }: {
  pass: string
  pass2: string
  onPass: (v: string) => void
  onPass2: (v: string) => void
}) {
  const strength = passStrength(pass)
  return (
    <>
      <div className="sv-pass-row">
        <Field label="Encryption passphrase">
          <Input
            mono
            type="password"
            value={pass}
            onChange={(ev) => onPass(ev.target.value)}
            placeholder="min 8 characters"
          />
        </Field>
        <Field label="Repeat passphrase">
          <Input
            mono
            type="password"
            invalid={!!pass2 && pass2 !== pass}
            value={pass2}
            onChange={(ev) => onPass2(ev.target.value)}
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
    </>
  )
}
