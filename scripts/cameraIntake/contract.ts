import { exactKeys } from '../graphicsPack/contract';
import { localPath } from '../graphicsIntake/paths';

export const BOUNDS = {
  entries: 200, sourceBytes: 32 * 1024 ** 2, totalBytes: 512 * 1024 ** 2,
  pixels: 240_000_000, work: 1_600_000_000, disk: 3 * 1024 ** 3,
  receiptBytes: 4 * 1024 ** 2, wallMs: 15 * 60_000, rssBytes: 1536 * 1024 ** 2,
  segments: 4096, ifds: 8, tags: 1024,
} as const;
export const METHOD = 'camera-intake-v1-baseline-exif-integer';
export type Orientation = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
export interface Options { input: string; out: string; assumeSrgb: boolean; allowHeld: boolean }
export const json = (value: unknown): string => JSON.stringify(value, null, 2) + '\n';

/** Only fixed categorical messages cross the CLI/report boundary. */
export class Refusal extends Error {
  constructor(readonly category: string) { super(category); }
}
export function refuse(category: string): never { throw new Refusal(category); }
export function category(error: unknown): string {
  return error instanceof Refusal ? error.category : 'file-integrity-or-operation-refused';
}
export function parseOptions(value: unknown): Options {
  exactKeys(value, ['input', 'out', 'assumeSrgb', 'allowHeld']);
  if (typeof value.input !== 'string' || typeof value.out !== 'string'
    || typeof value.assumeSrgb !== 'boolean' || typeof value.allowHeld !== 'boolean') refuse('operator-options-invalid');
  return { input: localPath(value.input), out: localPath(value.out), assumeSrgb: value.assumeSrgb, allowHeld: value.allowHeld };
}
export function deadline(started: number): void {
  if (performance.now() - started > BOUNDS.wallMs || process.memoryUsage().rss > BOUNDS.rssBytes) refuse('resource-limit');
}
