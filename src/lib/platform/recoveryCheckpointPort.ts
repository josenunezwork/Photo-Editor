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

export async function flushRecoveryCheckpoint(): Promise<RecoveryCheckpointResult> {
  try {
    return await writer?.() ?? { ok: false, saved: 0, failed: [] };
  } catch {
    return { ok: false, saved: 0, failed: [] };
  }
}
