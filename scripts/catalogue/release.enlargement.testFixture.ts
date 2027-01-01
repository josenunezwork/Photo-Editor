import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { createMethodFile } from './methodCreate';
import { releaseReviewRows } from './catalogueReleaseReview';
import { releaseSummaryText, runCatalogueRelease } from './release';

export const roots: string[] = [];
export async function removeRoots() {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
}

export function bandedPhoto(edge: number, h: number, opts: { withMark?: boolean; markVariant?: number } = {}) {
  const w = Math.round(h * 0.8), data = new Uint8Array(edge * edge * 4).fill(255);
  const x0 = Math.round((edge - w) / 2) + (opts.markVariant ?? 0) * 10, y0 = Math.round((edge - h) / 2);
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
    data.set((y - y0) % 90 < 6 ? [56, 72, 88, 255] : [70, 90, 110, 255], (y * edge + x) * 4);
  }
  if (opts.withMark) {
    for (let y = edge - 44; y < edge - 12; y++) for (let x = edge - 112; x < edge - 16; x++) {
      const text = y >= edge - 34 && y < edge - 22 && x >= edge - 96 && x < edge - 32 && (x - (edge - 112)) % 12 < 8;
      data.set(text ? [255, 255, 255, 255] : [20, 88, 156, 255], (y * edge + x) * 4);
    }
  }
  return { width: edge, height: edge, rgba: data, png: encodeRgba8Png({ width: edge, height: edge, data }) };
}

export async function releaseAndReview(png: Uint8Array, options: { baseline?: number; noSmaller?: true }, look?: object) {
  await mkdir('.tmp', { recursive: true });
  const root = resolve(await mkdtemp('.tmp/enlargement-more-marks-'));
  roots.push(root);
  const input = join(root, 'in'), out = join(root, 'out'), file = join(root, 'x.look.json');
  await mkdir(input);
  await writeFile(join(input, 'a.png'), png);
  if (look) await createMethodFile({ file, name: 'x', size: '1000x1000', margin: '0.075', removeLogo: true, ...look } as never);
  const report = await runCatalogueRelease({ input, out, concurrency: 1, jobs: 1, ...(look ? { look: file } : {}), ...options });
  const sheet = (await releaseReviewRows(out)).rows[0]!;
  return { row: report.rows[0]!, forReview: report.releasedForReview, summary: releaseSummaryText(report, 'r'), sheet };
}
