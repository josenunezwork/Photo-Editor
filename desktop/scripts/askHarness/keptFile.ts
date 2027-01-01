/** A model's file on this Mac: kept whole or not at all. */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

import type { FileAt } from './graphicsAsked';

export const isWhole = (bytes: Uint8Array, { byteLength, sha256 }: Pick<FileAt, 'byteLength' | 'sha256'>): boolean => bytes.byteLength === byteLength && createHash('sha256').update(bytes).digest('hex') === sha256;
/** Here, whole and unharmed. */
export function isSound(at: FileAt): boolean { try { return isWhole(readFileSync(at.path), at); } catch { return false; } }
/** Bytes that are not the model's are not kept, and no half of a file stays behind. */
export function keepFile(at: FileAt, bytes: Uint8Array): void {
  if (!isWhole(bytes, at)) throw new Error('This is not the file of the model, or it is damaged.');
  const part = `${at.path}.${process.pid.toString()}.part`;
  mkdirSync(dirname(at.path), { recursive: true });
  try { writeFileSync(part, bytes); renameSync(part, at.path); } catch (error) { rmSync(part, { force: true }); throw error; }
}
