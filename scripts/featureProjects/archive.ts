import { isRecord } from '@/lib/guards';
import { demand } from '../productFeatures/contract';

export const ARCHIVE_LIMITS = { maxEntries: 17, maxCompressedBytes: 128 * 1024 ** 2,
  maxEntryExpandedBytes: 8 * 1024 ** 2, maxTotalExpandedBytes: 128 * 1024 ** 2 };

/** Native manifests are generated deeper than job JSON; exact canonical bytes reject duplicate keys before use. */
export function parseManifest(bytes: Uint8Array): Record<string, unknown> {
  demand(bytes.byteLength <= 1024 ** 2, 'native manifest cap');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const value: unknown = JSON.parse(text);
  demand(JSON.stringify(value, null, 2) === text, 'noncanonical native manifest');
  demand(isRecord(value), 'native manifest object required');
  return value;
}
