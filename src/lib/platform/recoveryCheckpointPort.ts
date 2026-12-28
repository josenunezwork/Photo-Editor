export interface RecoveryCheckpointResult {
  readonly ok: boolean;
  readonly saved: number;
  readonly failed: readonly string[];
}

type Writer = () => Promise<RecoveryCheckpointResult>;
let writer: Writer | undefined;

/** Only the mounted canvas can confirm that live tab pixels reached recovery storage. */
export function registerRecoveryCheckpointWriter(next: Writer): () => void {
  writer = next;
  return () => { if (writer === next) writer = undefined; };
}

type CopyWriter = (tabIds: readonly string[]) => Promise<unknown>;
let copyWriter: CopyWriter | undefined;

/** Writes the recovery copies of single photos, for work that must not go on before they exist. */
export function registerRecoveryCopyWriter(next: CopyWriter): () => void {
  copyWriter = next;
  return () => { if (copyWriter === next) copyWriter = undefined; };
}

/** Ends once each copy has landed or failed; whoever needs one asks for it again, because a failure is not told here. */
export async function writeRecoveryCopies(tabIds: readonly string[]): Promise<void> {
  try { await copyWriter?.(tabIds); } catch { /* The photo still counts as one without a copy. */ }
}

export async function flushRecoveryCheckpoint(): Promise<RecoveryCheckpointResult> {
  try {
    const current = writer;
    const result = await current?.();
    return current === writer && result ? result : { ok: false, saved: 0, failed: [] };
  } catch {
    return { ok: false, saved: 0, failed: [] };
  }
}
