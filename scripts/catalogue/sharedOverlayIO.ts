import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, open, readdir, realpath, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import {
  planSharedOverlays, renderSharedOverlay, sampleSharedOverlay, sharedOverlayRegion,
  MIN_SHARED_OVERLAY_PHOTOS, type OverlayEstimate, type OverlayFit, type OverlaySample,
} from '@/lib/marketplace/sharedOverlay';
import { decodeSource } from '../marketplaceBatch/decode';
import { hash } from './identity';
import { inside, json, outputPath } from './storage';

export function refuseHeldOutPath(path: string): string {
  if (/holdout|heldout/iu.test(path)) throw new Error('Shared overlay processing refuses held-out paths');
  return path;
}

export async function readOverlayFile(path: string): Promise<Buffer> {
  const file = await open(refuseHeldOutPath(path), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!(await file.stat()).isFile()) throw new Error('Shared overlay input must be a regular file');
    return await file.readFile();
  } finally {
    await file.close();
  }
}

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

interface Input {
  path: string;
  sourceSha256: string;
  sample: OverlaySample | null;
  reason: string;
}

export async function removeSharedCatalogueOverlays(inputPath: string, outPath: string) {
  refuseHeldOutPath(inputPath);
  refuseHeldOutPath(outPath);
  const input = refuseHeldOutPath(await realpath(inputPath));
  const out = refuseHeldOutPath(await outputPath(outPath));
  if (inside(input, out) || inside(out, input)) throw new Error('Output must be separate from input');

  const names: string[] = [];
  for (const entry of await readdir(input, { withFileTypes: true })) {
    refuseHeldOutPath(entry.name);
    if (entry.isSymbolicLink()) throw new Error('Input symlinks are refused: ' + entry.name);
    if (entry.isFile() && /\.(png|jpe?g)$/iu.test(entry.name)) names.push(entry.name);
  }
  names.sort();
  if (!names.length) throw new Error('No PNG/JPEG files found in the input directory');

  await mkdir(dirname(out), { recursive: true });
  await mkdir(out);
  const started = performance.now();
  const inputs: Input[] = [];
  for (const path of names) {
    const bytes = await readOverlayFile(join(input, path)), sourceSha256 = hash(bytes), decoded = decodeSource(bytes);
    const sample = decoded.ok ? sampleSharedOverlay(path, sceneSignature(decoded.source), decoded.source) : null;
    const reason = !decoded.ok ? decoded.reason : !sample ? 'unsupported-corner' : !sample.edges.length ? 'no-corner-edges' : 'no-supported-cohort';
    inputs.push({ path, sourceSha256, sample, reason });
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

  await mkdir(join(out, 'images'));
  if (cohorts.length) await mkdir(join(out, 'estimates'));
  const written = new Set<string>();
  for (const [index, { template }] of cohorts.entries()) {
    if (written.has(template)) continue;
    await writeFile(join(out, template), estimatePng(plan[index]!.estimate), { flag: 'wx' });
    written.add(template);
  }

  const targetNames = inputs.map(row => fitByPhoto.get(row.path)?.fit.status === 'ready' ? basename(row.path, extname(row.path)) + '.png' : row.path);
  const counts = new Map<string, number>();
  for (const name of targetNames) counts.set(name.toLowerCase(), (counts.get(name.toLowerCase()) ?? 0) + 1);
  const rows = [];
  for (const [index, row] of inputs.entries()) {
    const { path, sourceSha256, sample } = row, assignment = fitByPhoto.get(path);
    const bytes = await readOverlayFile(join(input, path));
    if (hash(bytes) !== sourceSha256) throw new Error('Source changed during shared overlay estimation: ' + path);
    let outputBytes: Uint8Array = bytes;
    if (assignment?.fit.status === 'ready' && sample) {
      const decoded = decodeSource(bytes);
      if (!decoded.ok) throw new Error('Admitted shared overlay source could not be decoded: ' + path);
      const { width, height } = decoded.source;
      const data = renderSharedOverlay(decoded.source, sample, assignment.estimate, assignment.fit);
      outputBytes = encodeRgba8Png({ width, height, data });
    }
    const name = targetNames[index]!;
    const extension = extname(name);
    const output = 'images/' + (counts.get(name.toLowerCase()) === 1 ? name
      : basename(name, extension) + '--' + hash(path).slice(0, 12) + extension);
    await writeFile(join(out, output), outputBytes, { flag: 'wx' });
    rows.push({
      path, sourceSha256, output, outputSha256: hash(outputBytes),
      status: assignment?.fit.status === 'ready' ? 'removed' : 'abstained',
      reason: assignment?.fit.status === 'ready' ? null : assignment?.fit.status ?? abstentions.get(path) ?? row.reason,
      region: sample?.crop.roi ?? null,
      estimateSha256: assignment?.sha256 ?? null,
      fit: assignment?.fit ?? null,
    });
  }

  const receipt = {
    schema: 'catalogue-shared-overlay-v1',
    localOnly: true, providerRequests: 0, minimumDistinctScenes: MIN_SHARED_OVERLAY_PHOTOS,
    cohorts, rows,
  };
  await writeFile(join(out, 'shared-overlay.json'), json(receipt), { flag: 'wx' });
  const removed = rows.filter(row => row.status === 'removed').length;
  const runtime = { elapsedMs: performance.now() - started, peakRssMiB: process.resourceUsage().maxRSS / 1024 };
  return { removed, abstained: rows.length - removed, cohorts: cohorts.length, ...runtime };
}
