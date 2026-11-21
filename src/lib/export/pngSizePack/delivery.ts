import { hashBytes, hashText, type Outcome } from './contract';
import { isQuotaExceededError } from '@/lib/platform/errorLog';
import { STORAGE_FULL_OPERATION, storageFullMessage } from '@/lib/platform/storageFullCopy';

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
/** A fresh directory is private to one intent; the browser API has no atomic exclusive-create primitive. */
export async function deliverDirectory(intent: DeliveryIntent, parent: Directory, isLive: () => boolean,
  progress: (receipt: DeliveryReceipt) => void): Promise<DeliveryReceipt> {
  const receipt: DeliveryReceipt = { directory: `image-sizes-${intent.id}`, digest: intent.digest,
    files: intent.files.map(f => ({ filename: f.filename, state: 'unwritten' })) };
  const report = () => progress({ ...receipt, files: receipt.files.map(f => ({ ...f })) });
  let requiredBytes = intent.files.reduce((total, file) => total + file.bytes.byteLength, 0);
  try {
    alive(isLive);
    await absent(() => parent.getDirectoryHandle(receipt.directory)); alive(isLive);
    const directory = await parent.getDirectoryHandle(receipt.directory, { create: true }); alive(isLive);
    for await (const _entry of directory.values()) { void _entry; throw new Error('existing-entry'); }
    for (let index = 0; index < intent.files.length; index++) {
      alive(isLive);
      const file = intent.files[index]!, result = receipt.files[index]!;
      requiredBytes = file.bytes.byteLength;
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
  } catch (error) {
    receipt.error = isQuotaExceededError(error)
      ? storageFullMessage(STORAGE_FULL_OPERATION.exportFile, requiredBytes, undefined, 'drive')
      : error instanceof Error ? error.message : 'delivery-failed';
    const uncertain = receipt.files.find(f => f.state === 'uncertain');
    if (uncertain) uncertain.detail = receipt.error;
  }
  report(); return receipt;
}
