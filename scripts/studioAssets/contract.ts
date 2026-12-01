import { visibilityOptions, type VisibilityOptions } from './pixels/visibility';
import { exactKeys } from '../graphicsPack/contract';
import { localPath } from '../graphicsIntake/paths';

export const BOUNDS = {
  entries: 256, sourceBytes: 32 * 1024 ** 2, totalBytes: 512 * 1024 ** 2,
  pixels: 400_000_000, work: 1_600_000_000, disk: 4 * 1024 ** 3,
  receiptBytes: 2 * 1024 ** 2, wallMs: 15 * 60_000, rssBytes: 1536 * 1024 ** 2,
} as const;
export const METHOD = 'studio-assets-v1-linear-native';
export const NATIVE_LOGO_PIXEL_LIMIT = 1_000_000;
export type Anchor = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
export type Job = { mode: 'trim'; padding: number; canvas?: { width: number; height: number } }
  | { mode: 'mark'; logo: string; anchor: Anchor; inset: number; opacity: number; visibility?: VisibilityOptions & { lightLogo: string } };
export interface Options { input: string; out: string; assumeSrgb: boolean; allowHeld: boolean; job: Job }
export const json = (value: unknown): string => JSON.stringify(value, null, 2) + '\n';

export function integer(value: unknown, max = 8192): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > max) throw new Error('invalid-integer-option');
  return value;
}

export function parseOptions(value: unknown): Options {
  exactKeys(value, ['input', 'out', 'assumeSrgb', 'allowHeld', 'job']);
  if (typeof value.input !== 'string' || typeof value.out !== 'string'
    || typeof value.assumeSrgb !== 'boolean' || typeof value.allowHeld !== 'boolean') throw new Error('invalid-options');
  const job = value.job;
  exactKeys(job, ['mode'], ['padding', 'canvas', 'logo', 'anchor', 'inset', 'opacity', 'visibility']);
  let parsed: Job;
  if (job.mode === 'trim') {
    exactKeys(job, ['mode', 'padding'], ['canvas']);
    let canvas: { width: number; height: number } | undefined;
    if (job.canvas !== undefined) {
      exactKeys(job.canvas, ['width', 'height']);
      canvas = { width: integer(job.canvas.width), height: integer(job.canvas.height) };
      if (!canvas.width || !canvas.height || canvas.width * canvas.height > 16_000_000) throw new Error('canvas-dimension-limit');
    }
    parsed = { mode: 'trim', padding: integer(job.padding), ...(canvas ? { canvas } : {}) };
  } else if (job.mode === 'mark') {
    exactKeys(job, ['mode', 'logo', 'anchor', 'inset', 'opacity'], ['visibility']);
    if (typeof job.logo !== 'string' || !['top-left', 'top-right', 'bottom-left', 'bottom-right'].includes(String(job.anchor))
      || typeof job.opacity !== 'number' || !Number.isFinite(job.opacity) || job.opacity < 1 || job.opacity > 100) throw new Error('invalid-mark-options');
    let visibility: (VisibilityOptions & { lightLogo: string }) | undefined;
    if (job.visibility !== undefined) {
      exactKeys(job.visibility, ['lightLogo', 'minRatio', 'regions']);
      if (typeof job.visibility.lightLogo !== 'string') throw new Error('invalid-light-logo');
      visibility = { lightLogo: localPath(job.visibility.lightLogo), ...visibilityOptions({ minRatio: job.visibility.minRatio, regions: job.visibility.regions }) };
    }
    parsed = { mode: 'mark', logo: localPath(job.logo), anchor: job.anchor as Anchor, inset: integer(job.inset), opacity: job.opacity, ...(visibility ? { visibility } : {}) };
  } else throw new Error('unknown-operation');
  return { input: localPath(value.input), out: localPath(value.out), assumeSrgb: value.assumeSrgb, allowHeld: value.allowHeld, job: parsed };
}

export function deadline(started: number): void {
  if (performance.now() - started > BOUNDS.wallMs) throw new Error('wall-time-limit');
  if (process.memoryUsage().rss > BOUNDS.rssBytes) throw new Error('process-memory-limit');
}
