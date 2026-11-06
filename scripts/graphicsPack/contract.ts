import { createHash } from 'node:crypto';
import { isRecord } from '@/lib/guards';

export const LIMITS = {
  manifestBytes: 1_048_576, sourceBytes: 32 * 1024 * 1024,
  sourceSide: 8192, sourcePixels: 16_000_000,
  targetSide: 4096, targetPixels: 8_000_000,
  assets: 200, targets: 32, rows: 1000,
  diskBytes: 4 * 1024 ** 3, scratchBytes: 512 * 1024 ** 2,
  weightBytes: 96 * 1024 ** 2, rowWork: 100_000_000, totalWork: 2_000_000_000,
} as const;

export interface Asset {
  id: string; path: string; sha256: string; approved: true; colorSpace: 'srgb';
  attribution?: string;
}
export interface Target { id: string; width: number; height: number; background: 'white' }
export interface Manifest { schemaVersion: 1; assets: Asset[]; targets: Target[] }

export function sha256(bytes: Uint8Array | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export function exactKeys(value: unknown, required: string[], optional: string[] = []): asserts value is Record<string, unknown> {
  if (!isRecord(value) || required.some(key => !Object.hasOwn(value, key))
    || Object.keys(value).some(key => !required.includes(key) && !optional.includes(key))) {
    throw new Error('schema: missing or unknown fields');
  }
}

function label(value: unknown, maximum = 120): asserts value is string {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum || /[\u0000-\u001f\u007f]/u.test(value)) {
    throw new Error('schema: invalid text');
  }
}

export function dimensions(width: number, height: number, kind: 'source' | 'target'): void {
  const side = kind === 'source' ? LIMITS.sourceSide : LIMITS.targetSide;
  const pixels = kind === 'source' ? LIMITS.sourcePixels : LIMITS.targetPixels;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1
    || width > side || height > side || width * height > pixels) throw new Error(`${kind}-dimensions-limit`);
}

export function parseManifest(value: unknown): Manifest {
  exactKeys(value, ['schemaVersion', 'assets', 'targets']);
  if (value.schemaVersion !== 1 || !Array.isArray(value.assets) || !Array.isArray(value.targets)
    || !value.assets.length || value.assets.length > LIMITS.assets || !value.targets.length
    || value.targets.length > LIMITS.targets || value.assets.length * value.targets.length > LIMITS.rows) {
    throw new Error('schema: invalid version or batch size');
  }
  const assets = value.assets.map((entry): Asset => {
    exactKeys(entry, ['id', 'path', 'sha256', 'approved', 'colorSpace'], ['attribution']);
    label(entry.id); label(entry.path, 4096);
    if (entry.approved !== true || entry.colorSpace !== 'srgb' || typeof entry.sha256 !== 'string'
      || !/^[a-f0-9]{64}$/u.test(entry.sha256)) throw new Error('schema: approval, sRGB assertion and lowercase SHA-256 required');
    if (entry.attribution !== undefined) label(entry.attribution, 2000);
    return { id: entry.id, path: entry.path, sha256: entry.sha256, approved: true, colorSpace: 'srgb',
      ...(entry.attribution === undefined ? {} : { attribution: entry.attribution }) };
  });
  const targets = value.targets.map((entry): Target => {
    exactKeys(entry, ['id', 'width', 'height', 'background']);
    label(entry.id);
    if (typeof entry.width !== 'number' || typeof entry.height !== 'number' || entry.background !== 'white') {
      throw new Error('schema: numeric dimensions and explicit background: white required');
    }
    dimensions(entry.width, entry.height, 'target');
    return { id: entry.id, width: entry.width, height: entry.height, background: 'white' };
  });
  for (const entries of [assets, targets]) {
    if (new Set(entries.map(entry => entry.id)).size !== entries.length) throw new Error('schema: duplicate id');
  }
  // PNG's filtered bytes and deflate overhead fit below five bytes per pixel;
  // previews and reports reserve a further MiB for each planned case.
  const diskBound = assets.length * targets.reduce((n, t) => n + 5 * t.width * t.height + 1_048_576, 0);
  if (diskBound > LIMITS.diskBytes) throw new Error('batch-disk-limit');
  return { schemaVersion: 1, assets, targets };
}

export function slug(value: string): string {
  return value.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-+|-+$/gu, '').slice(0, 36) || 'item';
}

export function caseName(asset: Asset, target: Target, assetIndex: number, targetIndex: number): string {
  const binding = sha256(JSON.stringify({ sourceSha256: asset.sha256, target }));
  return `a${String(assetIndex + 1).padStart(3, '0')}-${slug(asset.id)}--t${String(targetIndex + 1).padStart(2, '0')}-${slug(target.id)}--${binding.slice(0, 16)}.png`;
}

export function reason(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 1000);
}
