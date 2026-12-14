/**
 * Whether the last project-thread write failed, remembered for the project it was written to. Every write records its
 * result, so a later save clears the warning and another project never shows it.
 */
export interface AskProjectStorageFlag { readonly key: string | null; readonly failed: boolean }

export const ASK_PROJECT_STORAGE_CLEAR: AskProjectStorageFlag = { key: null, failed: false };

export function recordAskProjectStorage(key: string | null, ok: boolean): AskProjectStorageFlag {
  return { key, failed: key !== null && !ok };
}
export function askProjectStorageFailed(flag: AskProjectStorageFlag, key: string | null): boolean {
  return flag.failed && flag.key === key;
}
