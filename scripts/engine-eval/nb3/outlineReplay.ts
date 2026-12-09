/**
 * Offline ($0) replay of the saved Nano Banana 3 cutout probe replies through `admitPaidOutline`, scored against the
 * probes' truth mattes. No data is committed; point it at the private probe folder:
 *
 *   npx vite-node scripts/engine-eval/nb3/outlineReplay.ts -- <root>/cutout [out.json]
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { admitPaidOutline, type PaidOutlineRaster } from '@/lib/automation/generalImage/paidOutlineMatte';
import { planGeminiOutlineCanvas, renderGeminiOutlineCarrier } from '../../generalImageWorker/geminiOutlineRequest';

function readPng(path: string): PaidOutlineRaster {
  const png = PNG.sync.read(readFileSync(path));
  return { width: png.width, height: png.height, rgba: new Uint8Array(png.data.buffer, png.data.byteOffset, png.data.byteLength) };
}

function iou(a: Uint8Array, b: Uint8Array): number {
  let inter = 0, union = 0;
  for (let i = 0; i < a.length; i++) { const x = a[i]! >= 128, y = b[i]! >= 128; if (x && y) inter++; if (x || y) union++; }
  return union ? inter / union : 0;
}

function main(): void {
  const [dir, outFile] = process.argv.slice(2).filter(a => a !== '--');
  if (!dir || /holdout|heldout/i.test(dir)) throw new Error('usage: outlineReplay.ts <root>/cutout [out.json]');
  const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8')) as { id: string; kind: string }[];
  const rows: Record<string, unknown>[] = [];
  for (const { id, kind } of meta) {
    const source = readPng(join(dir, 'inputs', `${id}.png`));
    const truthPng = readPng(join(dir, 'truth', `${id}_alpha.png`));
    const truth = Uint8Array.from({ length: truthPng.width * truthPng.height }, (_, i) => truthPng.rgba[i * 4]!);
    const plan = planGeminiOutlineCanvas(source.width, source.height);
    const carrier = renderGeminiOutlineCarrier(source, plan);
    const digest = createHash('sha256').update(source.rgba).digest('hex');
    for (const run of ['calls', 'calls-r2']) {
      const replyPath = join(dir, run, id, 'out-0.png');
      if (!existsSync(replyPath)) continue;
      const reply = readPng(replyPath);
      const started = performance.now();
      const result = admitPaidOutline({ source, carrier, reply, mapping: plan, sourcePixelDigest: digest });
      const ms = Math.round(performance.now() - started);
      const rawAlpha = Uint8Array.from({ length: reply.width * reply.height }, (_, i) => reply.rgba[i * 4 + 3]!);
      const row = {
        id, run, kind, ms, verdict: result.status,
        reason: result.status === 'refused' ? result.reason : null,
        iou: result.status === 'admitted' ? Number(iou(result.alpha, truth).toFixed(4)) : null,
        rawIou: reply.width === source.width && reply.height === source.height ? Number(iou(rawAlpha, truth).toFixed(4)) : null,
        measures: result.measures,
      };
      rows.push(row);
      const m = result.measures as Record<string, number>;
      console.log([id, run, row.verdict, row.reason ?? '', `iou=${row.iou ?? '-'}`, `raw=${row.rawIou}`,
        `err=${m.interiorError?.toFixed?.(2) ?? '-'}`, `shift=${m.dx ?? '?'},${m.dy ?? '?'}`, `warp=${m.warpTiles ?? '-'}`,
        `opaque=${(m.interiorOpaqueShare ?? NaN).toFixed(4)}`, `edge=${(m.edgeAgreement ?? NaN).toFixed(3)}`, `${ms}ms`].join('  '));
    }
  }
  if (outFile) writeFileSync(outFile, JSON.stringify(rows, null, 1));
}

main();
