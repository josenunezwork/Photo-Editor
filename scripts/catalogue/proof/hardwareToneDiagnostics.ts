import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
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
import { safeToneDevPath, toneDevDirectory, toneDevFile, toneDevOutput } from './toneDevPaths';

interface ReplayRow {
  path: string;
  source: string;
  variant: string;
  control: boolean;
  sourceEv: number;
  sourceWb: [number, number, number];
  appliedEv: number;
  wbGains: [number, number, number];
}

function outline(source: DecodedSource, data: ToneAnchorDiagnostic, kinds: readonly string[]) {
  const { width, height } = source;
  const out = source.rgba.slice();
  const layers = [
    [data.interior, [0, 180, 255]],
    [data.sweep, [180, 120, 255]],
    [data.hardware, kinds.includes('hardware') ? [0, 220, 70] : [255, 105, 0]],
    [data.glints, kinds.includes('glint') ? [0, 220, 70] : [240, 30, 140]],
  ] as const;
  for (const [mask, rgb] of layers) {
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
    const { interior, sweep, hardware, glints, neutralMaterial, ...data } = diagnostic ?? {};
    return { row, evidence, elapsedMs, data, outlineFile: diagnostic && option !== '--metrics-only' ? outlineFile : null };
  }));
  const plan = planAnchorToneMatch(photos.map(({ row, evidence }) => ({ id: row.path, productGroup: productToneGroup(row.path), ...evidence })));
  const results = photos.map(({ row, evidence, data, elapsedMs, outlineFile }) => {
    const adjustment = plan.adjustments.get(row.path)!;
    const residualEv = row.sourceEv + adjustment.exposureEv;
    const corrected = adjustment.wbGains.map((gain, c) => gain * row.sourceWb[c]!);
    const wbMean = corrected.reduce((sum, channel) => sum + channel, 0) / 3;
    const luts = buildToneChannelLuts(adjustment);
    const neutral = srgb8ToLab(...row.sourceWb.map((gain, c) => {
      const linear = 0.45 * gain * 2 ** row.sourceEv;
      const code = encodeLinear(linear);
      return luts[c]![code]!;
    }) as [number, number, number]);
    return { row, evidence, data, outlineFile, elapsedMs, adjustment, residualEv, neutral,
      wbResidual: corrected.map(gain => gain / wbMean - 1) };
  });
  const scored = results.filter(result => !result.row.control);
  const evMedian = median(scored.map(result => result.residualEv));
  const target = { l: median(scored.map(result => result.neutral.l)), a: median(scored.map(result => result.neutral.a)), b: median(scored.map(result => result.neutral.b)) };
  const distances = scored.map(result => deltaE2000Lab(target, result.neutral)).sort((a, b) => a - b);
  const report = { results, evMae: scored.reduce((sum, result) => sum + Math.abs(result.residualEv - evMedian), 0) / scored.length, distances };
  await writeFile(safeToneDevPath(join(out, set + '.json')), JSON.stringify(report, null, 2) + '\n');
  process.stdout.write(set + ' ' + JSON.stringify({ evMae: report.evMae, distances, cases: results.map(r =>
    [r.row.path.slice(0, 2), r.data.hardwarePixels, r.data.glintPixels, r.evidence.anchors.map(a => [a.kind, a.luminance, a.canExp]), r.adjustment.exposureEv]) }) + '\n');
}
