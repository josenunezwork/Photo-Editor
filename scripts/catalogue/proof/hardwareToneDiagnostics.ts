import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join, relative } from 'node:path';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { deltaE2000Lab, srgb8ToLab } from '@/lib/automation/agent/agentColorDifference';
import { encodeLinear, median } from '@/lib/marketplace/color';
import { productToneGroup } from '@/lib/marketplace/toneMatch';
import type { ToneAnchorDiagnostic } from '@/lib/marketplace/toneAnchorEvidence';
import { planAnchorToneMatch } from '@/lib/marketplace/toneAnchors';
import { decodeSource, type DecodedSource } from '../../marketplaceBatch/decode';
import { cutout, measure } from '../consistency';
import { measureHardwareTone } from '../hardwareTone';
import { buildToneChannelLuts } from '../toneMatch';
import { safeToneDevPath, toneDevDirectory, toneDevFile, toneDevImage, toneDevOutput } from './toneDevPaths';

interface ReplayRow {
  path: string;
  source: string;
  variant: string;
  control: boolean;
  sourceEv: number;
  sourceWb: [number, number, number];
  appliedEv: number;
  wbGains: [number, number, number];
  output: string;
  bodyLightnessError: number;
  driftLightnessError: number;
  hueErrorDegrees: number | null;
  driftHueErrorDegrees: number | null;
}

const escape = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;');

function figure(path: string, caption: string) {
  const url = path.split('/').map(encodeURIComponent).join('/');
  return `<figure><a href="${url}"><img src="${url}" alt="${escape(caption)}"></a><figcaption>${escape(caption)}</figcaption></figure>`;
}

function counts(diagnostic: ToneAnchorDiagnostic) {
  const { interior, sweep, hardware, glints, neutralMaterial, compact, ...data } = diagnostic;
  return data;
}

type Rgb = [number, number, number];
function neutralResult(row: ReplayRow, adjustment: { exposureEv: number; wbGains: readonly [number, number, number] }): Rgb {
  const luts = buildToneChannelLuts(adjustment);
  return row.sourceWb.map((gain, c) => {
    const linear = 0.45 * gain * 2 ** row.sourceEv;
    return luts[c]![encodeLinear(linear)]!;
  }) as Rgb;
}

function score(rows: readonly { residualEv: number; neutral: Rgb }[]) {
  const evMedian = median(rows.map(row => row.residualEv));
  const target = srgb8ToLab(...([0, 1, 2].map(c => median(rows.map(row => row.neutral[c]!))) as Rgb));
  const distances = rows.map(row => deltaE2000Lab(target, srgb8ToLab(...row.neutral))).sort((a, b) => a - b);
  const i = 0.9 * (distances.length - 1), lo = Math.floor(i);
  return {
    evMae: rows.reduce((sum, row) => sum + Math.abs(row.residualEv - evMedian), 0) / rows.length,
    deP90: distances[lo]! + (i - lo) * (distances[Math.ceil(i)]! - distances[lo]!),
    distances,
  };
}

function outline(source: DecodedSource, data: ToneAnchorDiagnostic, kinds: readonly string[]) {
  const { width, height } = source;
  const out = source.rgba.slice();
  const layers = [
    [data.interior, [0, 180, 255]],
    [data.sweep, [180, 120, 255]],
    [data.hardware, kinds.includes('hardware') ? [0, 220, 70] : [255, 105, 0]],
    [data.glints, kinds.includes('glint') ? [0, 220, 70] : [240, 30, 140]],
    [data.compact, [0, 220, 70]],
  ] as const;
  for (const [mask, rgb] of layers) {
    if (!mask) continue;
    for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
      const gx = Math.floor(x * data.width / width), gy = Math.floor(y * data.height / height);
      const i = gy * data.width + gx;
      if (mask[i] && (!mask[i - 1] || !mask[i + 1] || !mask[i - data.width] || !mask[i + data.width])) {
        out.set(rgb, (y * width + x) * 4);
      }
    }
  }
  return encodeRgba8Png({ width, height, data: out });
}

const [replayPath, outPath, option] = process.argv.slice(2);
if (!replayPath || !outPath) throw new Error('Provide the prior qualified development replay and fresh diagnostic directory');
const replay = await toneDevDirectory(replayPath, 'qualified');
const out = await toneDevOutput(outPath);
await mkdir(out);

for (const set of ['A', 'B', 'C']) {
  const cases = await toneDevDirectory(join(replay, set), set);
  const drifted = await toneDevDirectory(join(cases, 'drifted'), 'drifted');
  const { rows } = JSON.parse(await readFile(await toneDevFile(cases, 'comparison.json'), 'utf8')) as { rows: ReplayRow[] };
  const photos = await Promise.all(rows.filter(row => row.variant === 'hardware').map(async row => {
    const decoded = decodeSource(await readFile(await toneDevFile(drifted, row.path)));
    if (!decoded.ok) throw new Error(decoded.reason);
    const source = decoded.source;
    const matte = cutout(source);
    const measurement = measure(source, matte);
    const started = performance.now();
    let diagnostic: ToneAnchorDiagnostic | undefined;
    const evidence = measureHardwareTone(source, matte, measurement, data => { diagnostic = data; });
    const elapsedMs = performance.now() - started;
    const outlineFile = set + '-' + basename(row.path);
    const kinds = evidence.anchors.map(a => a.kind);
    if (diagnostic && option !== '--metrics-only') await writeFile(safeToneDevPath(join(out, outlineFile)), outline(source, diagnostic, kinds));
    return { row, evidence, elapsedMs, data: diagnostic ? counts(diagnostic) : null, outlineFile: diagnostic && option !== '--metrics-only' ? outlineFile : null };
  }));
  const samples = photos.map(({ row, evidence }) => ({ id: row.path, productGroup: productToneGroup(row.path), ...evidence }));
  const plan = planAnchorToneMatch(samples);
  const compactWbOnly = planAnchorToneMatch(samples.map(sample => ({
    ...sample, anchors: sample.anchors.map(anchor => anchor.kind === 'compact-hardware' ? { ...anchor, canExp: false } : anchor),
  })));
  const results = photos.map(({ row, evidence, data, elapsedMs, outlineFile }) => {
    const adjustment = plan.adjustments.get(row.path)!;
    const residualEv = row.sourceEv + adjustment.exposureEv;
    const corrected = adjustment.wbGains.map((gain, c) => gain * row.sourceWb[c]!);
    const wbMean = corrected.reduce((sum, channel) => sum + channel, 0) / 3;
    return { row, evidence, data, outlineFile, elapsedMs, adjustment, residualEv, neutral: neutralResult(row, adjustment),
      wbResidual: corrected.map(gain => gain / wbMean - 1) };
  });
  const scored = results.filter(result => !result.row.control);
  const ablation = score(scored.map(({ row }) => {
    const adjustment = compactWbOnly.adjustments.get(row.path)!;
    return { residualEv: row.sourceEv + adjustment.exposureEv, neutral: neutralResult(row, adjustment) };
  }));
  const report = { results, ...score(scored), compactWbOnly: ablation };
  await writeFile(safeToneDevPath(join(out, set + '.json')), JSON.stringify(report, null, 2) + '\n');
  if (option === '--sheets' && set !== 'C') {
    const tiles = await Promise.all(results.map(async ({ row, evidence, adjustment, outlineFile, residualEv, wbResidual }) => {
      const files = [
        ['clean', row.path, 'Clean reference'],
        ['drifted', row.path, 'Injected drift'],
        ['hardware', row.output, 'Hardware tone'],
      ] as const;
      const images = await Promise.all(files.map(async ([folder, name, label]) => {
        const dir = await toneDevDirectory(join(cases, folder), folder);
        const path = folder === 'hardware' ? await toneDevImage(dir, name) : await toneDevFile(dir, name);
        return figure(relative(out, path), label);
      }));
      const anchors = evidence.anchors.map(a => `${a.kind} (${a.pixels} pixels)`).join(', ') || 'Abstained';
      return `<article><h2>${escape(row.source)}</h2><p>${escape(anchors)} · EV ${row.sourceEv.toFixed(2)} / ${adjustment.exposureEv.toFixed(2)} / ${residualEv.toFixed(2)}
        · residual WB ${wbResidual.map(gain => (100 * gain).toFixed(1) + '%').join(' / ')} · body L* error ${row.driftLightnessError.toFixed(2)} → ${row.bodyLightnessError.toFixed(2)}</p>
        <div class="tiles">${images.join('')}${outlineFile ? figure(outlineFile, 'Anchor outlines') : ''}</div></article>`;
    }));
    const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Hardware tone · Set ${set}</title><style>
body{font:16px system-ui;margin:24px;background:#f4f0e9;color:#222}article{margin:24px 0}h2{font-size:18px;overflow-wrap:anywhere}
.tiles{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}figure{margin:0}img{width:100%;height:auto}
a:focus-visible{outline:3px solid #075f9e;outline-offset:2px}figcaption{padding-top:3px}</style>
<h1>Hardware tone · Set ${set}</h1><p>Open any tile at its original size. Outlines mark eligible interior in cyan, clipped sweep in purple, accepted samples in green, rejected hardware samples in orange and rejected glints in pink.</p>
<p>The EV triplet shows injected drift, applied correction and residual.</p>${tiles.join('')}</html>`;
    await writeFile(safeToneDevPath(join(out, 'set-' + set + '.html')), html);
  }
  process.stdout.write(set + ' ' + JSON.stringify({ evMae: report.evMae, deP90: report.deP90, cases: results.map(r =>
    [r.row.path.slice(0, 2), r.data?.hardwarePixels, r.data?.glintPixels, r.evidence.anchors.map(a => [a.kind, a.luminance, a.canExp]), r.adjustment.exposureEv]) }) + '\n');
}
