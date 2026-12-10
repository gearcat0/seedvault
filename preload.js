const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('seedvault', {
  /** Open the OS save dialog; returns the chosen file name (path stays in main). */
  chooseSavePath: () => ipcRenderer.invoke('choose-save-path'),
  /** Write the encrypted bytes to the path chosen by chooseSavePath. Ciphertext only. */
  saveEncrypted: (bytes) => ipcRenderer.invoke('save-encrypted', bytes),
  /** Copy text to the OS clipboard; main clears it ~30s later if unchanged. */
  copyText: (text) => ipcRenderer.send('copy-text', text),
  /** Tell main whether closing the window would lose entries. */
  setHasEntries: (v) => ipcRenderer.send('set-has-entries', v),
  /** `openssl version` of the local binary, or null if openssl isn't installed. */
  opensslVersion: () => ipcRenderer.invoke('openssl-version'),
  /** Watch-only export (public keys only). Main validates the document and
      renders the files; this returns exactly what would be written. */
  previewWatchOnly: (doc) => ipcRenderer.invoke('preview-watch-only', doc),
  /** Open the save dialog for the .json/.txt pair; returns the two file names. */
  chooseWatchOnlyPath: (opts) => ipcRenderer.invoke('choose-watch-only-path', opts),
  /** Write the plaintext pair, rendered by main from the validated document. */
  saveWatchOnly: (doc) => ipcRenderer.invoke('save-watch-only', doc),
  /** Write the encrypted pair. Marked watch-only ciphertext only. */
  saveWatchOnlyEncrypted: (payload) => ipcRenderer.invoke('save-watch-only-encrypted', payload),
})
