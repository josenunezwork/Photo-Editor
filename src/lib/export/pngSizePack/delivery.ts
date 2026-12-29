import { filenameFor, hashBytes, hashText, LIMITS, type Outcome, type Target, type WorkerReply } from './contract';
import { isRecord } from '@/lib/guards';
import { isQuotaExceededError } from '@/lib/platform/errorLog';
import { STORAGE_FULL_OPERATION, storageFullMessage } from '@/lib/platform/storageFullCopy';
import type { PackWorker } from './session';
import { isProcessReply } from './workerProtocol';

export interface DeliveryFile { filename: string; bytes: Uint8Array<ArrayBuffer>; hash: string }
export interface DeliveryIntent { generation: string; id: string; files: DeliveryFile[]; digest: string }
export interface FileReceipt { filename: string; state: 'unwritten' | 'uncertain' | 'saved' | 'download-requested'; detail?: string }
export interface DeliveryReceipt { directory: string; digest: string; files: FileReceipt[]; error?: string }
export interface WritableFile {
  createWritable(): Promise<{ write(bytes: Uint8Array<ArrayBuffer>): Promise<void>; close(): Promise<void>; abort(): Promise<void> }>;
  getFile(): Promise<{ size: number; arrayBuffer(): Promise<ArrayBuffer> }>;
}
export interface Directory {
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<Directory>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<WritableFile>;
  values(): AsyncIterable<unknown>;
}
export async function makeIntent(generation: string, rows: Outcome[]): Promise<DeliveryIntent> {
  const files = rows.map(row => {
    if (row.state !== 'ready' || !row.bytes || !row.filename || !row.hash || !/^[a-z0-9-]+\.png$/u.test(row.filename)) throw new Error('invalid-selection');
    return { filename: row.filename, bytes: row.bytes, hash: row.hash };
  });
  if (!files.length || new Set(files.map(f => f.filename)).size !== files.length) throw new Error('invalid-selection');
  const id = crypto.randomUUID();
  const digest = await hashText(JSON.stringify({ generation, id, files: files.map(f => ({ filename: f.filename, hash: f.hash, bytes: f.bytes.length })) }));
  return { generation, id, files, digest };
}
function alive(isLive: () => boolean) { if (!isLive()) throw new Error('stopped'); }
async function absent(probe: () => Promise<unknown>) {
  try { await probe(); } catch (error) {
    if (error instanceof DOMException && error.name === 'NotFoundError') return;
    throw error;
  }
  throw new Error('existing-entry');
}
async function openPrivateDirectory(parent: Directory, directoryName: string, isLive: () => boolean): Promise<Directory> {
  alive(isLive);
  await absent(() => parent.getDirectoryHandle(directoryName)); alive(isLive);
  const directory = await parent.getDirectoryHandle(directoryName, { create: true }); alive(isLive);
  for await (const _entry of directory.values()) { void _entry; throw new Error('existing-entry'); }
  return directory;
}
async function writeVerifiedFile(
  directory: Directory, file: DeliveryFile, result: FileReceipt, isLive: () => boolean, report: () => void,
): Promise<void> {
  if (await hashBytes(file.bytes) !== file.hash) throw new Error('output-changed'); alive(isLive);
  await absent(() => directory.getFileHandle(file.filename)); alive(isLive);
  // Creation can become visible even when its promise fails, so uncertainty
  // starts before the call and survives write, close and readback failures.
  result.state = 'uncertain'; report();
  const handle = await directory.getFileHandle(file.filename, { create: true }); alive(isLive);
  const writable = await handle.createWritable();
  try {
    alive(isLive); await writable.write(file.bytes); alive(isLive); await writable.close();
  } catch (error) { await writable.abort().catch(() => undefined); throw error; }
  const snapshot = await handle.getFile();
  if (snapshot.size !== file.bytes.length) throw new Error('readback-size-mismatch');
  const saved = new Uint8Array(await snapshot.arrayBuffer());
  if (saved.length !== file.bytes.length || saved.some((b, i) => b !== file.bytes[i])) throw new Error('readback-mismatch');
  result.state = 'saved'; report(); alive(isLive);
}
function formatDeliveryError(error: unknown, requiredBytes: number): string {
  return isQuotaExceededError(error)
    ? storageFullMessage(STORAGE_FULL_OPERATION.exportFile, requiredBytes, undefined, 'drive')
    : error instanceof Error ? error.message : 'delivery-failed';
}
/** A fresh directory is private to one intent; the browser API has no atomic exclusive-create primitive. */
export async function deliverDirectory(intent: DeliveryIntent, parent: Directory, isLive: () => boolean,
  progress: (receipt: DeliveryReceipt) => void): Promise<DeliveryReceipt> {
  const receipt: DeliveryReceipt = { directory: `image-sizes-${intent.id}`, digest: intent.digest,
    files: intent.files.map(f => ({ filename: f.filename, state: 'unwritten' })) };
  const report = () => progress({ ...receipt, files: receipt.files.map(f => ({ ...f })) });
  let requiredBytes = intent.files.reduce((total, file) => total + file.bytes.byteLength, 0);
  try {
    const directory = await openPrivateDirectory(parent, receipt.directory, isLive);
    for (let index = 0; index < intent.files.length; index++) {
      alive(isLive);
      const file = intent.files[index]!, result = receipt.files[index]!;
      requiredBytes = file.bytes.byteLength;
      await writeVerifiedFile(directory, file, result, isLive, report);
    }
  } catch (error) {
    receipt.error = formatDeliveryError(error, requiredBytes);
    const uncertain = receipt.files.find(f => f.state === 'uncertain');
    if (uncertain) uncertain.detail = receipt.error;
  }
  report(); return receipt;
}

/** Splits targets into groups that each fit in LIMITS.retainedBytes for a single source photo. */
function chunkTargetsForOneSource(targets: readonly Target[]): { readonly target: Target; readonly index: number }[][] {
  const indexed = targets.map((target, index) => ({ target, index }));
  const groups: { readonly target: Target; readonly index: number }[][] = [];
  let current: { readonly target: Target; readonly index: number }[] = [];
  let used = 0;
  let maxPreview = 0;
  for (const entry of indexed) {
    const px = entry.target.width * entry.target.height;
    const res = 5 * px + 65_536;
    const nextPreview = Math.max(maxPreview, 4 * px);
    if (current.length > 0 && used + res + nextPreview > LIMITS.retainedBytes) {
      groups.push(current);
      current = [entry];
      used = res;
      maxPreview = 4 * px;
    } else {
      current.push(entry);
      used += res;
      maxPreview = nextPreview;
    }
  }
  if (current.length > 0) groups.push(current);
  return groups;
}

function runWorkerSlice(
  createWorker: () => PackWorker,
  file: File,
  targets: Target[],
  isLive: () => boolean,
  onWorker?: (worker: PackWorker | null) => void,
): Promise<Outcome[]> {
  return new Promise((resolve, reject) => {
    if (!isLive()) { reject(new Error('stopped')); return; }
    const generation = crypto.randomUUID();
    const outcomes: Outcome[] = [];
    let worker: PackWorker;
    try { worker = createWorker(); } catch { reject(new Error('worker-failed')); return; }
    onWorker?.(worker);
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      worker.terminate();
      onWorker?.(null);
      if (error) reject(error); else resolve(outcomes);
    };
    worker.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
      if (!isLive()) { finish(new Error('stopped')); return; }
      if (isRecord(data) && typeof data.generation === 'string' && data.generation !== generation) return;
      if (!isProcessReply(data)) { finish(new Error('worker-failed')); return; }
      if ('failed' in data) { finish(new Error('worker-failed')); return; }
      if ('done' in data) { finish(); return; }
      outcomes.push(data.outcome);
    };
    worker.onerror = () => { finish(new Error('worker-failed')); };
    try {
      worker.postMessage({ task: 'process', generation, files: [file], targets, srgb: true });
    } catch { finish(new Error('worker-failed')); }
  });
}

export interface StreamPackInput {
  readonly files: readonly File[];
  readonly targets: readonly Target[];
  readonly parent: Directory;
  readonly createWorker: () => PackWorker;
  readonly isLive: () => boolean;
  readonly onWorker?: (worker: PackWorker | null) => void;
  readonly onOutcome: (outcome: Outcome) => void;
  readonly onReceipt: (receipt: DeliveryReceipt) => void;
}

/**
 * Processes one source photo at a time and writes each copy straight into a fresh directory with byte-verified
 * readback, dropping each copy's bytes immediately so batches never hit the 64 MB in-memory retention cap.
 */
export async function streamPackToDirectory(input: StreamPackInput): Promise<DeliveryReceipt> {
  const id = crypto.randomUUID();
  const receipt: DeliveryReceipt = { directory: `image-sizes-${id}`, digest: id, files: [] };
  const report = () => input.onReceipt({ ...receipt, files: receipt.files.map(f => ({ ...f })) });
  let requiredBytes = 0;
  try {
    const directory = await openPrivateDirectory(input.parent, receipt.directory, input.isLive);
    report();
    const groups = chunkTargetsForOneSource(input.targets);
    const seen = new Map<string, number>();
    for (let sourceIndex = 0; sourceIndex < input.files.length; sourceIndex++) {
      alive(input.isLive);
      const file = input.files[sourceIndex]!;
      let recordedSourceHash = false;
      for (const group of groups) {
        alive(input.isLive);
        const sliceOutcomes = await runWorkerSlice(input.createWorker, file, group.map(entry => entry.target), input.isLive, input.onWorker);
        for (const raw of sliceOutcomes) {
          alive(input.isLive);
          const entry = group[raw.targetIndex];
          if (!entry) throw new Error('worker-failed');
          let duplicateOf: number | undefined;
          if (raw.sourceHash) {
            const firstIndex = seen.get(raw.sourceHash);
            if (firstIndex !== undefined && firstIndex !== sourceIndex) duplicateOf = firstIndex;
            else if (!recordedSourceHash) { seen.set(raw.sourceHash, sourceIndex); recordedSourceHash = true; }
          }
          const remapped: Outcome = {
            ...raw,
            id: `${sourceIndex}:${entry.index}`,
            sourceIndex,
            targetIndex: entry.index,
            duplicateOf,
          };
          if (remapped.state === 'ready' && remapped.bytes && remapped.hash && remapped.sourceHash) {
            const filename = filenameFor(remapped, remapped.sourceHash);
            requiredBytes = remapped.bytes.byteLength;
            const fileReceipt: FileReceipt = { filename, state: 'unwritten' };
            receipt.files.push(fileReceipt);
            await writeVerifiedFile(directory, { filename, bytes: remapped.bytes, hash: remapped.hash }, fileReceipt, input.isLive, report);
            // Release pixel bytes immediately after verified write so memory stays bounded to one source.
            input.onOutcome({ ...remapped, filename, byteLength: remapped.bytes.byteLength, bytes: undefined });
          } else {
            input.onOutcome(remapped);
          }
        }
      }
    }
  } catch (error) {
    receipt.error = formatDeliveryError(error, requiredBytes);
    const uncertain = receipt.files.find(f => f.state === 'uncertain');
    if (uncertain) uncertain.detail = receipt.error;
  }
  report();
  return receipt;
}
