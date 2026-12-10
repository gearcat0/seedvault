// Seed Vault — Electron main process.
// Enforces the app's promises: no network, no temp files, and only two kinds
// of file ever touch disk, both via the save dialog: the encrypted backup, and
// the watch-only export (public keys only, rendered here from validated data).
const { app, BrowserWindow, dialog, ipcMain, session, clipboard, screen } = require('electron')
const { execFile } = require('child_process')
const fs = require('fs/promises')
const path = require('path')

// The app loads only local files; kill every other protocol at the network layer.
const ALLOWED_URL = /^(file:|devtools:|chrome-extension:|about:blank)/

const { defaultZoomFor, attachZoomControls } = require('./zoom')
const {
  renderWatchOnlyJson, renderWatchOnlyText, isMarkedCiphertext, watchOnlyPaths,
} = require('./watchonly')

let hasEntries = false
// What has been written this session -- so the close warning can say when a
// watch-only export is the ONLY thing saved (it cannot restore anything).
let savedBackup = false
let savedWatchOnly = false
let clipboardTimer = null

function createWindow() {
  const display = screen.getPrimaryDisplay()
  const zoom = defaultZoomFor(display)
  const work = display.workAreaSize
  // Scale the window with the zoom, but never larger than the usable work area
  // (so a scaled-up window can't overflow the screen).
  const fit = (base, avail) => Math.min(Math.round(base * zoom), avail)

  const win = new BrowserWindow({
    width: fit(1280, work.width),
    height: fit(860, work.height),
    minWidth: fit(900, work.width),
    minHeight: fit(600, work.height),
    backgroundColor: '#08080a',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      zoomFactor: zoom,
    },
  })
  win.removeMenu()
  attachZoomControls(win, zoom)
  win.loadFile('index.html')

  win.on('close', (e) => {
    if (!hasEntries) return
    const onlyWatch = savedWatchOnly && !savedBackup
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning',
      buttons: ['Stay', 'Discard and quit'],
      defaultId: 0,
      cancelId: 0,
      title: onlyWatch ? 'No backup saved' : 'Unsaved entries',
      message: onlyWatch
        ? 'You saved a watch-only export, but NO encrypted backup.'
        : 'Entries are kept in memory only and will be lost.',
      detail: onlyWatch
        ? 'The watch-only files hold public keys only and cannot restore any wallet. Your seed phrases have not been saved and are gone when the window closes. Stay and use "Encrypt & export" to save them.'
        : 'If you have not encrypted & exported yet, your entries are gone when the window closes.',
    })
    if (choice === 0) e.preventDefault()
  })
}

app.whenReady().then(() => {
  // Deny all network requests that are not local files — the "no network"
  // promise is enforced, not just observed.
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: !ALLOWED_URL.test(details.url) })
  })
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('web-contents-created', (_e, contents) => {
  contents.on('will-navigate', (e) => e.preventDefault())
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
})

app.on('window-all-closed', () => app.quit())

// Renderer tells us whether closing would lose data.
ipcMain.on('set-has-entries', (_e, v) => { hasEntries = !!v })

// Saving is two steps so the renderer can put the chosen file name into the
// armor's comment header: pick the destination first, then write. The
// renderer never supplies a path — only the path chosen here is written to.
let pendingSavePath = null

ipcMain.handle('choose-save-path', async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender)
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    defaultPath: 'seeds.md.enc',
    filters: [{ name: 'Encrypted backup', extensions: ['enc'] }],
  })
  if (canceled || !filePath) return { canceled: true }
  pendingSavePath = filePath
  return { canceled: false, name: path.basename(filePath) }
})

// Write the ciphertext (and nothing else) to the previously chosen path.
// Accepts only armored OpenSSL output: optional `#` comment lines, then
// base64 whose first bytes decode to the "Salted__" magic ("U2FsdGVk").
ipcMain.handle('save-encrypted', async (_e, bytes) => {
  const text = bytes instanceof Uint8Array ? Buffer.from(bytes).toString('latin1') : ''
  if (!/^(#[^\n]*\n)*U2FsdGVk/.test(text)) {
    throw new Error('refusing to write: not an OpenSSL-encrypted payload')
  }
  if (!pendingSavePath) throw new Error('no destination chosen')
  const target = pendingSavePath
  pendingSavePath = null
  await fs.writeFile(target, Buffer.from(bytes))
  savedBackup = true
  return { canceled: false, path: target, bytes: bytes.length }
})

// ---------- watch-only export (public keys only -- NOT a backup) ----------
// The renderer sends a structured document, never file contents: watchonly.js
// validates every field and renders the .json and .txt here. One export
// writes that pair, optionally encrypted (`.enc` appended to both).

// What the modal previews is exactly what save-watch-only writes.
ipcMain.handle('preview-watch-only', (_e, doc) => ({
  json: renderWatchOnlyJson(doc),
  text: renderWatchOnlyText(doc),
}))

let pendingWatchOnly = null

const exists = (p) => fs.access(p).then(() => true, () => false)

ipcMain.handle('choose-watch-only-path', async (e, opts) => {
  const encrypted = !!(opts && opts.encrypted)
  const win = BrowserWindow.fromWebContents(e.sender)
  pendingWatchOnly = null
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: 'Save watch-only export (not a backup)',
    defaultPath: 'watch-only-NOT-A-BACKUP.json' + (encrypted ? '.enc' : ''),
    filters: encrypted
      ? [{ name: 'Encrypted watch-only export', extensions: ['enc'] }]
      : [{ name: 'Watch-only export', extensions: ['json', 'txt'] }],
  })
  if (canceled || !filePath) return { canceled: true }
  const paths = watchOnlyPaths(filePath, encrypted)
  // The dialog only asked about the one name it was given; ask about the rest.
  const clobbered = []
  for (const p of [paths.json, paths.text]) if (p !== filePath && await exists(p)) clobbered.push(p)
  if (clobbered.length) {
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning',
      buttons: ['Cancel', 'Replace'],
      defaultId: 0,
      cancelId: 0,
      title: 'Replace existing file?',
      message: 'This export writes two files, and ' + (clobbered.length > 1 ? 'both already exist.' : 'one of them already exists.'),
      detail: clobbered.join('\n'),
    })
    if (response !== 1) return { canceled: true }
  }
  pendingWatchOnly = { ...paths, encrypted }
  return { canceled: false, json: path.basename(paths.json), text: path.basename(paths.text) }
})

function takeWatchOnlyPaths(encrypted) {
  const pending = pendingWatchOnly
  pendingWatchOnly = null
  if (!pending || pending.encrypted !== encrypted) throw new Error('no destination chosen')
  return pending
}

// Plaintext pair: rendered here from the validated document.
ipcMain.handle('save-watch-only', async (_e, doc) => {
  const json = renderWatchOnlyJson(doc)
  const text = renderWatchOnlyText(doc)
  const target = takeWatchOnlyPaths(false)
  await fs.writeFile(target.json, json, 'ascii')
  await fs.writeFile(target.text, text, 'ascii')
  savedWatchOnly = true
  return { json: target.json, text: target.text }
})

// Encrypted pair: ciphertext only, and only if its plaintext comment header
// starts with the watch-only marker -- this path cannot write an unmarked
// `.enc` that could pass for a seed backup.
ipcMain.handle('save-watch-only-encrypted', async (_e, payload) => {
  const { json, text } = payload || {}
  if (!isMarkedCiphertext(json) || !isMarkedCiphertext(text)) {
    throw new Error('refusing to write: not a marked watch-only ciphertext')
  }
  const target = takeWatchOnlyPaths(true)
  await fs.writeFile(target.json, Buffer.from(json))
  await fs.writeFile(target.text, Buffer.from(text))
  savedWatchOnly = true
  return { json: target.json, text: target.text }
})

// `openssl version` of the local binary, for the export's comment header —
// documents a version known to exist alongside the file. null if not installed.
let opensslVersionCache
ipcMain.handle('openssl-version', () => new Promise((resolve) => {
  if (opensslVersionCache !== undefined) return resolve(opensslVersionCache)
  execFile('openssl', ['version'], { timeout: 3000 }, (err, stdout) => {
    opensslVersionCache = err ? null : String(stdout).trim()
    resolve(opensslVersionCache)
  })
}))

// Copy to clipboard; auto-clear after 30s unless the user copied something else since.
ipcMain.on('copy-text', (_e, text) => {
  clipboard.writeText(String(text))
  if (clipboardTimer) clearTimeout(clipboardTimer)
  clipboardTimer = setTimeout(() => {
    if (clipboard.readText() === String(text)) clipboard.clear()
  }, 30000)
})
