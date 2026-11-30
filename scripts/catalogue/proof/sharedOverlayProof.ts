// Run through the shared test slot with vite-node. Supply the two named development folders,
// a fresh output directory and, optionally, the directory containing the retained badge runs.
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeSource } from '../../marketplaceBatch/decode';
import { hash } from '../identity';
import { readOverlayFile, refuseHeldOutPath, removeSharedCatalogueOverlays } from '../sharedOverlayIO';
import { json, outputPath } from '../storage';

type Frame = { width: number; height: number; rgba: Uint8Array };
type Box = { x: number; y: number; width: number; height: number };
type Template = { width: number; height: number; rgba: Uint8Array };
type Row = {
  path: string; sourceSha256: string; output: string; outputSha256: string;
  status: 'removed' | 'abstained'; reason: string | null; region: Box | null; estimateSha256: string | null;
  fit: { dx: number; dy: number; residual: { mae: number; p95: number; max: number } | null } | null;
};
type Receipt = {
  cohorts: { estimateSha256: string; mode: string; template: string; maskPixels: number }[];
  rows: Row[];
};

async function file(path: string) {
  refuseHeldOutPath(path);
  const resolved = refuseHeldOutPath(await realpath(path));
  return readOverlayFile(resolved);
}

async function readFrame(path: string) {
  const decoded = decodeSource(await file(path));
  if (!decoded.ok) throw new Error(path + ' ' + decoded.reason);
  return decoded.source;
}

function encode(frame: Frame) {
  return encodeRgba8Png({ width: frame.width, height: frame.height, data: frame.rgba });
}

function canvas(width: number, height: number, color = 255): Frame {
  const rgba = new Uint8Array(width * height * 4).fill(color);
  if (color !== 255) for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
  return { width, height, rgba };
}

function stamp(to: Frame, from: Frame, x: number, y: number) {
  for (let row = 0; row < from.height; row++) {
    const start = row * from.width * 4;
    to.rgba.set(from.rgba.subarray(start, start + from.width * 4), ((row + y) * to.width + x) * 4);
  }
}

function crop(frame: Frame, box: Box): Frame {
  const out = canvas(box.width, box.height);
  for (let y = 0; y < box.height; y++) {
    const start = ((box.y + y) * frame.width + box.x) * 4;
    out.rgba.set(frame.rgba.subarray(start, start + box.width * 4), y * box.width * 4);
  }
  return out;
}

function corner(frame: Frame): Box {
  const width = Math.ceil(frame.width * .27), height = Math.ceil(frame.height * .10);
  return { x: frame.width - width, y: frame.height - height, width, height };
}

function flatMetrics(before: Frame, after: Frame, indices: readonly number[], reference = 255) {
  let maeBefore = 0, maeAfter = 0, energyBefore = 0, energyAfter = 0;
  for (const p of indices) {
    for (let c = 0; c < 3; c++) {
      const b = before.rgba[p * 4 + c]! - reference, a = after.rgba[p * 4 + c]! - reference;
      maeBefore += Math.abs(b); maeAfter += Math.abs(a);
      energyBefore += b ** 2; energyAfter += a ** 2;
    }
  }
  return {
    beforeMae: maeBefore / (indices.length * 3), afterMae: maeAfter / (indices.length * 3),
    ghostRmsRatio: energyBefore ? Math.sqrt(energyAfter / energyBefore) : null,
  };
}

function templateIndices(width: number, height: number, t: Template, left: number, top: number, halo = 0): number[] {
  const marked = new Set<number>();
  for (let y = 0; y < t.height; y++) {
    for (let x = 0; x < t.width; x++) {
      if (!t.rgba[(y * t.width + x) * 4 + 3]) continue;
      for (let yy = Math.max(0, top + y - halo); yy <= Math.min(height - 1, top + y + halo); yy++) {
        for (let xx = Math.max(0, left + x - halo); xx <= Math.min(width - 1, left + x + halo); xx++) marked.add(yy * width + xx);
      }
    }
  }
  return [...marked];
}

function exterior(before: Frame, after: Frame, indices: readonly number[]) {
  if (before.width !== after.width || before.height !== after.height) throw new Error('Output grid differs');
  const inside = new Set(indices);
  let count = 0;
  for (let p = 0; p < before.width * before.height; p++) {
    const i = p * 4;
    if (before.rgba[i] === after.rgba[i] && before.rgba[i + 1] === after.rgba[i + 1]
      && before.rgba[i + 2] === after.rgba[i + 2] && before.rgba[i + 3] === after.rgba[i + 3]) continue;
    if (before.rgba[i + 3] !== after.rgba[i + 3] || !inside.has(p)) count++;
  }
  return count;
}

// These are the registered evaluation boxes from the three retained single-photo requests.
const savedBadgeTasks: Record<string, { id: string; box: Box }> = {
  '55-24_22_Gear_Metal_blue.jpg': { id: 'T6-badge-55', box: { x: 230, y: 284, width: 90, height: 36 } },
  '57-12_wide_Double_Tier.jpg': { id: 'T7-badge-57', box: { x: 222, y: 275, width: 98, height: 45 } },
  '65-18-43361RO_f.jpg': { id: 'T8-badge-65', box: { x: 245, y: 288, width: 75, height: 32 } },
};

async function savedBaseline(root: string, { id, box }: { id: string; box: Box }, input: Frame, output: Frame) {
  const dir = join(root, id + '__r1');
  const source = await readFrame(join(dir, 'source.png')), result = await readFrame(join(dir, 'result.png'));
  if (source.width !== input.width || source.height !== input.height) {
    return { task: id, comparable: false, reason: 'different-source-dimensions',
      savedSize: [source.width, source.height], inputSize: [input.width, input.height] };
  }
  let deltaSum = 0, deltaMax = 0;
  for (let i = 0; i < source.rgba.length; i++) {
    const delta = Math.abs(source.rgba[i]! - input.rgba[i]!);
    deltaSum += delta;
    deltaMax = Math.max(deltaMax, delta);
  }
  const sourceMae = deltaSum / source.rgba.length;
  // The archived PNG used browser JPEG decoding. A sub-code-level average permits rounding differences only.
  if (sourceMae > .6 || deltaMax > 6) {
    return { task: id, comparable: false, reason: 'different-source-pixels', sourceMae };
  }
  const indices: number[] = [];
  for (let y = box.y; y < box.y + box.height; y++) {
    for (let x = box.x; x < box.x + box.width; x++) indices.push(y * source.width + x);
  }

  return {
    task: id, comparable: true, sourceMae, evaluationBox: box,
    saved: flatMetrics(source, result, indices), cohort: flatMetrics(input, output, indices),
    savedExteriorChanged: exterior(source, result, indices),
  };
}

async function prove(folder: string, input: string, out: string, saved?: string) {
  if (basename(input) !== folder) throw new Error('Expected named development folder ' + folder);
  await mkdir(out);
  const native = join(out, 'native');
  const nativeTime = await removeSharedCatalogueOverlays(input, native);
  const receipt = JSON.parse((await file(join(native, 'shared-overlay.json'))).toString()) as Receipt;
  if (receipt.cohorts.length !== 1) throw new Error('Expected one reusable mark in ' + folder);
  const cohort = receipt.cohorts[0]!;
  const template = await readFrame(join(native, cohort.template));
  const plantedInput = join(out, 'planted-input'), captures = join(out, 'images');
  await mkdir(plantedInput);
  await mkdir(captures);
  const panels: { before: Frame; after: Frame }[] = [];
  const rows = [];
  for (const [index, row] of receipt.rows.entries()) {
    const source = await readFrame(join(input, row.path)), output = await readFrame(join(native, row.output));
    const loc = row.region, accepted = row.status === 'removed';
    const x = (loc?.x ?? 0) + (row.fit?.dx ?? 0), y = (loc?.y ?? 0) + (row.fit?.dy ?? 0);
    const estimated = loc && row.estimateSha256 === cohort.estimateSha256;
    const touched = accepted ? templateIndices(source.width, source.height, template, x, y) : [];
    const exteriorChanged = exterior(source, output, touched);
    if (exteriorChanged || (!accepted && row.sourceSha256 !== row.outputSha256)) throw new Error('Preservation failed: ' + row.path);
    const proxy = estimated ? flatMetrics(source, output, templateIndices(source.width, source.height, template, x, y, 2)) : null;
    const before = crop(source, corner(source)), after = crop(output, corner(source));
    panels.push({ before, after });
    const name = String(index + 1).padStart(2, '0');
    await writeFile(join(captures, name + '-before.png'), encode(source), { flag: 'wx' });
    await writeFile(join(captures, name + '-after.png'), encode(output), { flag: 'wx' });

    // Put the real development photo at its original pixel size above a known clean extension.
    // The template is estimated from the original cohort, then transplanted onto the new substrate.
    const planted = canvas(1100, 1120);
    stamp(planted, source, 0, 0);
    const left = planted.width - template.width, top = planted.height - template.height;
    if (source.height > top) throw new Error('The development photo overlaps its planted control margin');
    for (const p of templateIndices(planted.width, planted.height, template, left, top)) {
      const templatePixel = (Math.floor(p / planted.width) - top) * template.width + p % planted.width - left;
      const a = template.rgba[templatePixel * 4 + 3]! / 255;
      for (let c = 0; c < 3; c++) planted.rgba[p * 4 + c] = Math.round(255 * (1 - a) + template.rgba[templatePixel * 4 + c]! * a);
    }
    await writeFile(join(plantedInput, name + '.png'), encode(planted), { flag: 'wx' });
    const task = savedBadgeTasks[row.path];
    rows.push({
      path: row.path, size: [source.width, source.height], status: row.status, reason: row.reason,
      residual: row.fit?.residual ?? null, exteriorChanged,
      backdropProxy: proxy,
      savedSinglePhoto: task && saved ? await savedBaseline(saved, task, source, output) : null,
      sourceSha256: hash(await file(join(input, row.path))), resultSha256: row.outputSha256,
    });
  }

  const plantedOut = join(out, 'planted-output');
  const plantedTime = await removeSharedCatalogueOverlays(plantedInput, plantedOut);
  const planted = JSON.parse((await file(join(plantedOut, 'shared-overlay.json'))).toString()) as Receipt;
  const plantedRows: (ReturnType<typeof flatMetrics> & {
    status: Row['status']; reason: string | null; exteriorChanged: number;
  })[] = [];
  for (const row of planted.rows) {
    const before = await readFrame(join(plantedInput, row.path)), after = await readFrame(join(plantedOut, row.output));
    const { width, height } = before;
    const support = templateIndices(width, height, template, width - template.width, height - template.height);
    const outside = exterior(before, after, support);
    if (outside) throw new Error('Planted exterior changed: ' + row.path);
    plantedRows.push({
      status: row.status, reason: row.reason, exteriorChanged: outside,
      ...flatMetrics(before, after, templateIndices(width, height, template, width - template.width, height - template.height, 2)),
    });
  }

  const names = rows.map((row, index) => {
    const name = String(index + 1).padStart(2, '0');
    const label = row.path.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
    return `<article><h2>${name} ${label} · ${row.status}</h2><div>${['before', 'after'].map(stage =>
      `<a href="images/${name}-${stage}.png"><img src="images/${name}-${stage}.png" alt="${stage}"></a>`).join('')}</div></article>`;
  });
  await writeFile(join(out, 'contact-sheet.html'), `<!doctype html><meta charset="utf-8"><title>${folder} before and after</title>
<style>body{background:#eee;color:#222;font:16px system-ui;margin:24px}h2{font-size:16px}article div{display:flex;gap:8px}img{width:280px;object-fit:contain;background:#fff;aspect-ratio:1}</style>
<h1>${folder} before and after</h1>${names.join('\n')}`, { flag: 'wx' });
  const perPage = 8;
  const nativeCropPages: string[] = [];
  for (let index = 0; index < panels.length; index += perPage) {
    const page = panels.slice(index, index + perPage);
    const w = Math.max(...page.map(p => p.before.width)), h = Math.max(...page.map(p => p.before.height));
    const sheet = canvas(w * 2 + 12, (h + 6) * page.length, 218);
    for (const [n, panel] of page.entries()) {
      stamp(sheet, panel.before, 0, n * (h + 6));
      stamp(sheet, panel.after, w + 12, n * (h + 6));
    }
    const path = 'native-crops-' + (1 + index / perPage) + '.png';
    await writeFile(join(out, path), encode(sheet), { flag: 'wx' });
    nativeCropPages.push(path);
  }
  return {
    folder, nativeTime, plantedTime, nativeCropPages, estimate: cohort,
    rows: rows.map((row, index) => ({ ...row, plantedTruth: plantedRows[index] })),
  };
}

const { values } = parseArgs({ options: {
  mailboxes: { type: 'string' }, 'lockers-1000': { type: 'string' }, out: { type: 'string' }, saved: { type: 'string' },
} });
if (!values.mailboxes || !values['lockers-1000'] || !values.out) {
  throw new Error('Supply --mailboxes DIR --lockers-1000 DIR --out FRESH_DIR [--saved RETAINED_BADGE_RUNS_DIR]');
}
const out = refuseHeldOutPath(await outputPath(refuseHeldOutPath(values.out)));
await mkdir(out);
const groups = [];
for (const group of ['mailboxes', 'lockers-1000'] as const) {
  const input = refuseHeldOutPath(await realpath(refuseHeldOutPath(values[group]!)));
  groups.push(await prove(group, input, join(out, group), group === 'lockers-1000' ? values.saved : undefined));
  console.log(group + ' complete');
}
await writeFile(join(out, 'proof.json'), json({
  schema: 'catalogue-shared-overlay-proof-v1', reference: 'Independent known clean white extension on each development photo',
  actualProxy: 'Clean white assumption, scored on cohort mask plus two native pixels; no exact clean SKU reference established',
  ghostMetric: 'Ratio of after to before RGB RMS against the stated reference',
  groups,
}), { flag: 'wx' });
