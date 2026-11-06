import { exactKeys } from '../graphicsPack/contract';
import { localPath } from '../graphicsIntake/paths';
import type { FitPlan } from '../graphicsPack/render';

export const CAPS = { rows: 200, entries: 1024, fileBytes: 32 * 1024 ** 2,
  evidenceBytes: 512 * 1024 ** 2, jsonBytes: 4 * 1024 ** 2,
  diskBytes: 2 * 1024 ** 3, deliveryBytes: 1024 ** 3, cardPixels: 200_000_000, samples: 3 } as const;
export interface Rect { x: number; y: number; width: number; height: number }
export interface Config { batch: string; photos: string; box: Rect; skuField: string | null;
  approvedSrgbWhite: true; allowHeld: boolean }
export interface FileRecord { name: string; bytes: number; sha256: string }
export interface RootIdentity { root: string; files: { name: string; identity: string }[] }
export interface Originals { batch: RootIdentity; photos: RootIdentity }
export interface Row {
  row: number; id: string; fields: Record<string, string>; sku: string;
  master: string | null; masterSha256: string | null; photos: FileRecord[];
  status: 'ready' | 'held'; reasons: string[]; fit: FitPlan | null;
  output: string | null; outputSha256: string | null; pixelSha256: string | null;
  preview: string | null;
}
export interface Plan {
  version: 1; engine: string; config: Config; originals: Originals; batch: FileRecord[]; photos: FileRecord[];
  width: number; height: number; rows: Row[];
}
export const json = (value: unknown): string => JSON.stringify(value, null, 2) + '\n';
export function requireThat(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
export function parseBox(value: unknown): Rect {
  exactKeys(value, ['x', 'y', 'width', 'height']);
  const { x, y, width, height } = value;
  requireThat([x, y, width, height].every(n => typeof n === 'number' && Number.isSafeInteger(n)), 'box-integers-required');
  requireThat(Number(x) >= 0 && Number(y) >= 0 && Number(width) > 0 && Number(height) > 0
    && Number(x) + Number(width) <= 2400 && Number(y) + Number(height) <= 2400, 'box-out-of-bounds');
  return { x: Number(x), y: Number(y), width: Number(width), height: Number(height) };
}
export function parseConfig(value: unknown): Config {
  exactKeys(value, ['batch', 'photos', 'box', 'skuField', 'approvedSrgbWhite', 'allowHeld']);
  requireThat(typeof value.batch === 'string' && typeof value.photos === 'string', 'source-paths-required');
  requireThat(value.approvedSrgbWhite === true && typeof value.allowHeld === 'boolean', 'explicit-color-and-held-assertions-required');
  requireThat(value.skuField === null || (typeof value.skuField === 'string' && /^[a-z][a-z0-9_]{0,31}$/u.test(value.skuField)), 'invalid-sku-field');
  return { batch: localPath(value.batch), photos: localPath(value.photos), box: parseBox(value.box),
    skuField: value.skuField, approvedSrgbWhite: true, allowHeld: value.allowHeld };
}
export function safeSku(value: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/u.test(value)
    && !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/iu.test(value);
}
export function parseOriginals(value: unknown): Originals {
  exactKeys(value, ['batch', 'photos']);
  const roots = [value.batch, value.photos].map(root => {
    exactKeys(root, ['root', 'files']);
    requireThat(typeof root.root === 'string' && /^[0-9]{1,30}:[0-9]{1,30}$/u.test(root.root), 'invalid-original-root-identity');
    requireThat(Array.isArray(root.files) && root.files.length <= CAPS.entries, 'invalid-original-file-identities');
    const files = root.files.map(file => {
      exactKeys(file, ['name', 'identity']);
      requireThat(typeof file.name === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$/u.test(file.name)
        && typeof file.identity === 'string' && /^[0-9]{1,30}:[0-9]{1,30}$/u.test(file.identity), 'invalid-original-file-identity');
      return { name: file.name, identity: file.identity };
    });
    requireThat(new Set(files.map(f => f.name)).size === files.length, 'duplicate-original-file-identity');
    return { root: root.root, files };
  });
  return { batch: roots[0]!, photos: roots[1]! };
}
