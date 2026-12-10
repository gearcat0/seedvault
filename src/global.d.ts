import type { WatchOnlyDoc } from './lib/watchonly'

declare global {
  interface Window {
    seedvault?: {
      chooseSavePath(): Promise<{ canceled: boolean; name?: string }>
      saveEncrypted(bytes: Uint8Array): Promise<{ canceled: boolean; path?: string; bytes?: number }>
      copyText(text: string): void
      setHasEntries(v: boolean): void
      opensslVersion(): Promise<string | null>
      previewWatchOnly(doc: WatchOnlyDoc): Promise<{ json: string; text: string }>
      chooseWatchOnlyPath(opts: { encrypted: boolean }): Promise<{ canceled: boolean; json?: string; text?: string }>
      saveWatchOnly(doc: WatchOnlyDoc): Promise<{ json: string; text: string }>
      saveWatchOnlyEncrypted(payload: { json: Uint8Array; text: Uint8Array }): Promise<{ json: string; text: string }>
    }
  }
}
