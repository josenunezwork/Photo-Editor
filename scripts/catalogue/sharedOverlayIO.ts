import { createHash } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { deserialize, serialize } from 'node:v8';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import {
  planSharedOverlays, renderSharedOverlay, sampleSharedOverlay, sharedOverlayRegion,
  MIN_SHARED_OVERLAY_PHOTOS, type OverlayEstimate, type OverlayFit, type OverlaySample,
} from '@/lib/marketplace/sharedOverlay';
import { decodeSource } from '../marketplaceBatch/decode';
import { hash } from './identity';
import { directory } from './storage';
import { PersistentPhotoWorker } from './batchSupervisor';
import { writeBatchTriage } from './batchTriage';
import { batchDigest, batchInput, batchJson, batchOutputRoot, batchRead, batchWrite, refuseHeldOutPath, withBatchJournal } from './batchJournal';
export { refuseHeldOutPath } from './batchJournal';
export const readOverlayFile = batchRead;

function sceneSignature(source: { width: number; height: number; rgba: Uint8Array }): string {
  // Cropped artwork and filename changes cannot turn the same underlying photograph into extra evidence.
  const { width, height, rgba } = source, crop = sharedOverlayRegion(width, height);
  const pixels: number[] = [];
  for (let row = 0; row < 48; row++) {
    for (let col = 0; col < 48; col++) {
      const x = Math.floor((col + .5) * width / 48), y = Math.floor((row + .5) * height / 48);
      if (x >= crop.x && y >= crop.y) continue;
      const index = (y * width + x) * 4;
      pixels.push(rgba[index]!, rgba[index + 1]!, rgba[index + 2]!, rgba[index + 3]!);
    }
  }
  return hash(Uint8Array.from(pixels));
}

function estimateHash(estimate: OverlayEstimate): string {
  const { width, height, mode, mask, alpha, ink } = estimate;
  const values = Buffer.alloc((alpha.length + ink.length) * 4);
  alpha.forEach((value, index) => values.writeFloatLE(value, index * 4));
  ink.forEach((value, index) => values.writeFloatLE(value, (index + alpha.length) * 4));
  return createHash('sha256').update(JSON.stringify([width, height, mode])).update(mask).update(values).digest('hex');
}

function estimatePng(estimate: OverlayEstimate): Uint8Array {
  const data = new Uint8Array(estimate.mask.length * 4);
  for (let i = 0; i < estimate.mask.length; i++) {
    if (!estimate.mask[i]) continue;
    data[i * 4] = Math.round(estimate.ink[i * 3]!);
    data[i * 4 + 1] = Math.round(estimate.ink[i * 3 + 1]!);
    data[i * 4 + 2] = Math.round(estimate.ink[i * 3 + 2]!);
    data[i * 4 + 3] = Math.round(estimate.alpha[i]! * 255);
  }
  return encodeRgba8Png({ width: estimate.width, height: estimate.height, data });
}

export type OverlayWork =
  | { bytes: Uint8Array; path: string; render?: undefined }
  | { bytes: Uint8Array; path: string; render: { sample: OverlaySample; estimate: OverlayEstimate; fit: OverlayFit } };
type OverlayWorkResult = { sample: OverlaySample | null; reason: string } | { encoded: Uint8Array };

export function overlayPhoto(work: OverlayWork): OverlayWorkResult {
  const decoded = decodeSource(work.bytes);
  if (work.render) {
    if (!decoded.ok) throw new Error('Admitted shared overlay source could not be decoded: ' + work.path);
    const { sample, estimate, fit } = work.render;
    const { width, height } = decoded.source;
    const data = renderSharedOverlay(decoded.source, sample, estimate, fit);
    return { encoded: encodeRgba8Png({ width, height, data }) };
  }
  const sample = decoded.ok ? sampleSharedOverlay(work.path, sceneSignature(decoded.source), decoded.source) : null;
  const reason = !decoded.ok ? decoded.reason : !sample ? 'unsupported-corner' : !sample.edges.length ? 'no-corner-edges' : 'no-supported-cohort';
  return { sample, reason };
}

interface Input {
  path: string;
  sourceSha256: string | null;
  sample: OverlaySample | null;
  reason: string;
}

interface OverlayRow {
  path: string;
  sourceSha256: string | null;
  output: string | null;
  outputSha256: string | null;
  status: 'removed' | 'abstained' | 'failed';
  reason: string | null;
  region: OverlaySample['crop']['roi'] | null;
  estimateSha256: string | null;
  fit: OverlayFit | null;
}

interface SampleReceipt { samplePath: string | null; reason: string }
type Receipt = SampleReceipt | OverlayRow;

export async function removeSharedCatalogueOverlays(inputPath: string, outPath: string, resume = false) {
  const input = await batchInput(inputPath);
  const out = await batchOutputRoot(outPath, input);

  const names: string[] = [];
  for (const entry of await readdir(input, { withFileTypes: true })) {
    refuseHeldOutPath(entry.name);
    if (entry.isSymbolicLink()) throw new Error('Input symlinks are refused: ' + entry.name);
    if (entry.isFile() && /\.(png|jpe?g)$/iu.test(entry.name)) names.push(entry.name);
  }
  names.sort();
  if (!names.length) throw new Error('No PNG/JPEG files found in the input directory');

  return withBatchJournal<Receipt, { removed: number; abstained: number; failed: number; cohorts: number; elapsedMs: number; peakRssMiB: number }>(
    out, { stage: 'shared-overlay-v1', input }, resume, async journal => {
    const worker = new PersistentPhotoWorker<OverlayWork, OverlayWorkResult>('overlay');
    try {
      const started = performance.now();
      await directory(join(out, '.samples'));
      const inputs: Input[] = [];
      for (const path of names) {
        const bytes = await readOverlayFile(join(input, path)).catch(() => null);
        const sourceSha256 = bytes && hash(bytes);
        const receipt = await journal.run('sample:' + path, sourceSha256, batchDigest('shared-overlay-sample-v1'), 'sample-corner', async () => {
          if (!bytes) throw new Error('source-unreadable');
          const response = await worker.request({ bytes, path });
          if (!('sample' in response)) throw new Error('Invalid overlay sample response');
          const { sample, reason } = response;
          const samplePath = sample?.edges.length ? '.samples/' + hash(path) + '.bin' : null;
          const outputs = [];
          if (samplePath) {
            const encoded = serialize(sample);
            await batchWrite(out, samplePath, encoded);
            outputs.push({ path: samplePath, sha256: hash(encoded) });
          }
          return { result: { samplePath, reason }, outputs, status: samplePath ? 'completed' : 'abstained', reason: samplePath ? null : reason };
        });
        const samplePath = receipt.result && 'samplePath' in receipt.result ? receipt.result.samplePath : null;
        const sample = samplePath ? deserialize(await batchRead(join(out, samplePath))) as OverlaySample : null;
        inputs.push({ path, sourceSha256, sample, reason: receipt.result?.reason ?? receipt.reason ?? 'source-unreadable' });
      }
      const samples = inputs.flatMap(row => row.sample?.edges.length ? [row.sample] : []);
      const { cohorts: plan, abstentions } = planSharedOverlays(samples);
      const fitByPhoto = new Map<string, { sha256: string; estimate: OverlayEstimate; fit: OverlayFit }>();
      const cohorts = plan.map(({ estimate, fits }) => {
        const sha256 = estimateHash(estimate);
        for (const [path, fit] of fits) fitByPhoto.set(path, { sha256, estimate, fit });
        const { mask, mode, width, height } = estimate;
        return {
          estimateSha256: sha256, mode, width, height,
          candidates: [...fits.keys()], distinctAcceptedScenes: new Set(samples.filter(({ id }) => fits.get(id)?.status === 'ready').map(s => s.scene)).size,
          maskPixels: mask.reduce((count, v) => count + Number(v !== 0), 0),
          template: 'estimates/' + sha256 + '.png',
        };
      });

      await directory(join(out, 'images'));
      if (cohorts.length) await directory(join(out, 'estimates'));
      const written = new Set<string>();
      for (const [index, { template }] of cohorts.entries()) {
        if (written.has(template)) continue;
        await batchWrite(out, template, estimatePng(plan[index]!.estimate));
        written.add(template);
      }

      const targetNames = inputs.map(row => fitByPhoto.get(row.path)?.fit.status === 'ready' ? basename(row.path, extname(row.path)) + '.png' : row.path);
      const counts = new Map<string, number>();
      for (const name of targetNames) counts.set(name.toLowerCase(), (counts.get(name.toLowerCase()) ?? 0) + 1);
      const rows: OverlayRow[] = [];
      for (const [index, row] of inputs.entries()) {
        const { path, sourceSha256, sample } = row, assignment = fitByPhoto.get(path);
        const name = targetNames[index]!;
        const extension = extname(name);
        const output = 'images/' + (counts.get(name.toLowerCase()) === 1 ? name
          : basename(name, extension) + '--' + hash(path).slice(0, 12) + extension);
        const ready = assignment?.fit.status === 'ready';
        const reason = ready ? null : assignment?.fit.status ?? abstentions.get(path) ?? row.reason;
        const details = { path, sourceSha256, region: sample?.crop.roi ?? null, estimateSha256: assignment?.sha256 ?? null, fit: assignment?.fit ?? null };
        const config = batchDigest({ output, stage: 'render-v1', reason, estimate: details.estimateSha256, fit: details.fit });
        const receipt = await journal.run('render:' + path, sourceSha256, config, 'render-overlay', async () => {
          const bytes = await readOverlayFile(join(input, path));
          if (hash(bytes) !== sourceSha256) throw new Error('Source changed during shared overlay estimation: ' + path);
          let outputBytes: Uint8Array = bytes;
          if (ready && sample) {
            const response = await worker.request({ bytes, path, render: { sample, estimate: assignment.estimate, fit: assignment.fit } });
            if (!('encoded' in response)) throw new Error('Invalid overlay render response');
            outputBytes = response.encoded;
          }
          await batchWrite(out, output, outputBytes);
          const outputSha256 = hash(outputBytes);
          const result: OverlayRow = { ...details, output, outputSha256, status: ready ? 'removed' : 'abstained', reason };
          return { result, outputs: [{ path: output, sha256: outputSha256 }], status: ready ? 'completed' : 'abstained', reason };
        });
        rows.push(receipt.result && 'path' in receipt.result ? receipt.result
          : { ...details, output: null, outputSha256: null, status: 'failed', reason: receipt.reason });
      }

      const receipt = {
        schema: 'catalogue-shared-overlay-v1',
        localOnly: true, providerRequests: 0, minimumDistinctScenes: MIN_SHARED_OVERLAY_PHOTOS,
        cohorts, rows,
      };
      await batchJson(out, 'shared-overlay.json', receipt);
      const journalRows = new Map([...journal.rows()].map(row => [row.key, row]));
      await writeBatchTriage(out, 'Shared Overlay Removal', rows.map(row => ({
        photo: row.path, before: join(input, row.path), after: row.output ? join(out, row.output) : undefined,
        status: row.status === 'removed' ? 'completed' : row.status,
        stage: 'render-overlay', action: row.status === 'removed' ? 'Removed the shared corner overlay' : row.output ? 'Copied the original' : 'No candidate',
        reasons: row.reason ? [row.reason] : [],
        severity: [row.fit?.residual?.max ?? 0, row.fit?.surroundMax ?? 0],
        durationMs: journalRows.get('render:' + row.path)?.durationMs,
      })));
      const removed = rows.filter(row => row.status === 'removed').length;
      const runtime = { elapsedMs: performance.now() - started, peakRssMiB: process.resourceUsage().maxRSS / 1024 };
      return { removed, abstained: rows.filter(row => row.status === 'abstained').length, failed: rows.filter(row => row.status === 'failed').length, cohorts: cohorts.length, ...runtime };
    } finally {
      await worker.close();
    }
  });
}
