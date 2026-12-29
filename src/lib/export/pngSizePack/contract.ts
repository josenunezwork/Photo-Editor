import type { LayoutTransform } from '@/lib/marketplace/layout';

export const LIMITS = {
  sources: 24, targets: 8, sourceBytes: 32 * 1024 ** 2,
  sourceSide: 8192, sourcePixels: 8_000_000, targetSide: 4096, targetPixels: 2_073_600,
  scratchBytes: 256 * 1024 ** 2, weightBytes: 96 * 1024 ** 2,
  rowWork: 100_000_000, totalWork: 400_000_000, retainedBytes: 64 * 1024 ** 2,
} as const;
export interface Target { name: string; width: number; height: number }
export interface FitPlan { transform: LayoutTransform; scratchBytes: number; work: number }
export interface RunRequest { generation: string; files: File[]; targets: Target[]; srgb: true }
export interface Outcome {
  id: string; sourceIndex: number; targetIndex: number; sourceName: string; target: Target;
  state: 'pending' | 'ready' | 'held'; reason?: string; sourceHash?: string;
  duplicateOf?: number; filename?: string; hash?: string; bytes?: Uint8Array<ArrayBuffer>;
  /** Saved byte count when written directly to a folder and freed from memory. */
  byteLength?: number;
}
export type WorkerReply = { generation: string; outcome: Outcome } | { generation: string; done: true } | { generation: string; failed: true };
export function dimensions(width: number, height: number, kind: 'source' | 'target'): void {
  const side = kind === 'source' ? LIMITS.sourceSide : LIMITS.targetSide;
  const pixels = kind === 'source' ? LIMITS.sourcePixels : LIMITS.targetPixels;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1
    || width > side || height > side || width * height > pixels) throw new Error(`${kind}-dimensions-limit`);
}
export function targetReason(target: Target, targets: Target[]): string | undefined {
  if (!target.name.trim() || target.name.length > 80 || /[\u0000-\u001f\u007f]/u.test(target.name)) return 'target-name';
  if (targets.filter(t => t.name.trim().toLowerCase() === target.name.trim().toLowerCase()).length > 1
    || targets.filter(t => t.width === target.width && t.height === target.height).length > 1) return 'duplicate-target';
  try { dimensions(target.width, target.height, 'target'); } catch { return 'target-dimensions-limit'; }
  return undefined;
}
export function pendingOutcomes(files: File[], targets: Target[]): Outcome[] {
  return files.flatMap((file, sourceIndex) => targets.map((target, targetIndex) => ({
    id: `${sourceIndex}:${targetIndex}`, sourceIndex, targetIndex, sourceName: file.name, target, state: 'pending' as const,
  })));
}
export async function hashBytes(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('');
}
export async function hashText(value: string): Promise<string> { return hashBytes(new TextEncoder().encode(value)); }
export function filenameFor(row: Outcome, sourceHash: string): string {
  const slug = (s: string) => s.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-+|-+$/gu, '').slice(0, 32) || 'image';
  const filenameDimensions = [row.target.width, row.target.height].join('x');
  return `s${String(row.sourceIndex + 1).padStart(2, '0')}-${slug(row.sourceName.replace(/\.(?:png|jpe?g)$/iu, ''))}--t${row.targetIndex + 1}-${slug(row.target.name)}-${filenameDimensions}--${sourceHash.slice(0, 12)}.png`;
}
