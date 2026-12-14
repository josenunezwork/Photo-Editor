/**
 * The project threads whose last write failed, keyed by conversation key. Every write records its result for its own
 * project, so a later save clears that project's warning and another project's save never clears it.
 */
export type AskProjectStorageFlag = ReadonlySet<string>;

export const ASK_PROJECT_STORAGE_CLEAR: AskProjectStorageFlag = new Set<string>();

/** Returns the same flag when nothing changes, so a React state update with it is a no-op. */
export function recordAskProjectStorage(flag: AskProjectStorageFlag, key: string | null, ok: boolean): AskProjectStorageFlag {
  if (key === null || flag.has(key) === !ok) return flag;
  const next = new Set(flag);
  if (ok) next.delete(key); else next.add(key);
  return next;
}
export function askProjectStorageFailed(flag: AskProjectStorageFlag, key: string | null): boolean {
  return key !== null && flag.has(key);
}
