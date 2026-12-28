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

let changeOfPhotosWaits = false;

/** True while a person's change of photos stands still for a copy, which must not give way to that same change. */
export const changeOfPhotosWaitsForCopies = (): boolean => changeOfPhotosWaits;

/** As `writeRecoveryCopies`, for a change of photos under way. After `longestMs` the copies give way to it again and are written later. */
export async function writeRecoveryCopiesWithin(tabIds: readonly string[], longestMs: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  changeOfPhotosWaits = true;
  try { await Promise.race([writeRecoveryCopies(tabIds), new Promise<void>(resolve => { timer = setTimeout(resolve, longestMs); })]); }
  finally { changeOfPhotosWaits = false; clearTimeout(timer); }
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
