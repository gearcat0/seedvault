// Build and sign the Windows installers on the maintainer's machine.
//
// The Certum certificate lives in SimplySign's cloud HSM behind a one-time
// code from the SimplySign phone app, so it cannot sit in CI.
//
//   1. Log in to SimplySign Desktop. The certificate then appears in the
//      Windows certificate store for about two hours.
//   2. $env:SEEDVAULT_WIN_CERT_SHA1 = '<the certificate thumbprint>'
//   3. pnpm dist:win:signed
//
// Signing happens INSIDE electron-builder, so the app's own .exe is signed
// before it is packed into the installers and latest.yml's sha512 describes
// the signed installer.
//
// This checks every .exe it produced before you upload anything.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs'

const fail = (msg) => {
  console.error(`\n✗ ${msg}\n`)
  process.exit(1)
}

if (process.platform !== 'win32') fail('Run this on Windows, logged in to SimplySign Desktop.')

// Quotes and spaces are dropped: cmd.exe keeps `set X='…'`'s quotes in the value.
const thumb = (process.env.SEEDVAULT_WIN_CERT_SHA1 ?? '').replace(/[\s'"]/g, '').toUpperCase()
if (!/^[0-9A-F]{40}$/.test(thumb)) {
  fail(
    'Set SEEDVAULT_WIN_CERT_SHA1 to the certificate thumbprint (40 hex characters).\n' +
      '  PowerShell: Get-ChildItem Cert:\\CurrentUser\\My | Format-List Subject, Thumbprint'
  )
}

const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
const publisher = pkg.build?.win?.signtoolOptions?.publisherName
if (!publisher) fail('Set build.win.signtoolOptions.publisherName in package.json to the certificate subject CN.')

// One command string through the shell (pnpm is pnpm.cmd on Windows, which
// Node only runs via a shell). Everything in it is fixed or validated above.
const run = (command) => {
  const r = spawnSync(command, { stdio: 'inherit', shell: true })
  if (r.status !== 0) fail(`${command} failed`)
}

// electron-builder never clears release/, so an older version's installer
// could sit beside the new one and be uploaded by mistake. Clear the previous
// build's upload candidates first.
if (existsSync('release')) {
  for (const f of readdirSync('release')) {
    if (/\.(exe|blockmap)$/.test(f) || f === 'latest.yml') rmSync(`release/${f}`)
  }
}

// The suite round-trips against the OpenSSL CLI; say so plainly if it is missing.
if (spawnSync('openssl', ['version'], { shell: true }).status !== 0) {
  fail(
    'openssl is not on PATH; the tests need it. Git for Windows ships one:\n' +
      "  PowerShell: $env:PATH += ';C:\\Program Files\\Git\\usr\\bin'"
  )
}
run('pnpm test')
run('pnpm run build')
run(`pnpm exec electron-builder --win --publish never -c.win.signtoolOptions.certificateSha1=${thumb}`)

// Every .exe we hand out must carry a valid, timestamped signature from the
// configured publisher: the installer, the portable build, and the app itself.
const exes = [
  ...readdirSync('release').filter((f) => f.endsWith('.exe')).map((f) => `release\\${f}`),
  `release\\win-unpacked\\${pkg.build.productName}.exe`,
]
if (exes.length < 3) fail(`Expected the installer and the portable build in release/, found: ${exes.join(', ')}`)
for (const exe of exes) {
  const ps = spawnSync(
    'powershell',
    [
      '-NoProfile',
      '-Command',
      `$s = Get-AuthenticodeSignature '${exe}'; ` +
        `"$($s.Status)|$($s.SignerCertificate.Subject)|$([bool]$s.TimeStamperCertificate)"`,
    ],
    { encoding: 'utf8' }
  )
  const [status, subject, stamped] = ps.stdout.trim().split('|')
  if (status !== 'Valid') fail(`${exe}: signature status is ${status || 'unknown'}, not Valid.`)
  if (!subject.includes(`CN=${publisher}`)) fail(`${exe}: signed by "${subject}", but publisherName is "${publisher}".`)
  if (stamped !== 'True') fail(`${exe}: the signature has no timestamp; it would stop verifying when the certificate expires.`)
  console.log(`✓ ${exe} is signed by ${subject}, timestamped.`)
}

const uploads = readdirSync('release')
  .filter((f) => /\.(exe|blockmap)$/.test(f) || f === 'latest.yml')
  .map((f) => `"release/${f}"`)
console.log('\nAttach them to the draft release:')
console.log(`  gh release upload v${pkg.version} ${uploads.join(' ')}\n`)
