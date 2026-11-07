import { isRecord } from '@/lib/guards';
import { LIMITS, type RunRequest, type WorkerReply } from './contract';
import type { DeliveryIntent } from './delivery';

export type PackTask = 'process' | 'zip';
export type PackRequest = (RunRequest & { task: 'process' }) | (DeliveryIntent & { task: 'zip' });
export type ZipReply = { id: string; zip: Uint8Array<ArrayBuffer> } | { id: string; failed: true };

export function isPackRequest(value: unknown, phase: PackTask): value is PackRequest {
  if (!isRecord(value) || value.task !== phase || typeof value.generation !== 'string' || !value.generation
    || !Array.isArray(value.files) || !value.files.length) return false;
  if (phase === 'process') return value.srgb === true && value.files.length <= LIMITS.sources
    && value.files.every(file => file instanceof File) && Array.isArray(value.targets)
    && value.targets.length > 0 && value.targets.length <= LIMITS.targets
    && value.targets.every(target => isRecord(target) && typeof target.name === 'string'
      && typeof target.width === 'number' && typeof target.height === 'number');
  return typeof value.id === 'string' && Boolean(value.id) && typeof value.digest === 'string'
    && value.files.length <= LIMITS.sources * LIMITS.targets
    && value.files.every(file => isRecord(file) && typeof file.filename === 'string'
      && /^[a-z0-9-]+\.png$/u.test(file.filename) && file.bytes instanceof Uint8Array && typeof file.hash === 'string')
    && new Set(value.files.map(file => file.filename)).size === value.files.length;
}

export function isProcessReply(value: unknown): value is WorkerReply {
  if (!isRecord(value) || typeof value.generation !== 'string') return false;
  if ('failed' in value) return value.failed === true;
  if ('done' in value) return value.done === true;
  const row = value.outcome;
  return isRecord(row) && typeof row.id === 'string' && isRecord(row.target)
    && typeof row.sourceName === 'string' && Number.isInteger(row.sourceIndex) && Number.isInteger(row.targetIndex)
    && typeof row.target.name === 'string' && typeof row.target.width === 'number' && typeof row.target.height === 'number'
    && (row.state === 'held' && typeof row.reason === 'string' || row.state === 'ready'
      && row.bytes instanceof Uint8Array && typeof row.hash === 'string' && typeof row.filename === 'string');
}

export function isZipReply(value: unknown): value is ZipReply {
  return isRecord(value) && typeof value.id === 'string'
    && ('failed' in value ? value.failed === true : value.zip instanceof Uint8Array);
}
