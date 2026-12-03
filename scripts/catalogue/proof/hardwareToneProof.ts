import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { safeToneDevPath, toneDevDirectory, toneDevFile, toneDevImage, toneDevOutput } from './toneDevPaths';
import { deltaE2000Lab, srgb8ToLab } from '@/lib/automation/agent/agentColorDifference';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { encodeLinear, median, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { erode } from '@/lib/marketplace/morphology';
import { decodeSource, type DecodedSource } from '../../marketplaceBatch/decode';
import { cutout, measure } from '../consistency';
import { renderHardwareTone } from '../hardwareTone';
import { fixCatalogue, reportCatalogue } from '../consistencyIO';
import { buildToneChannelLuts, type AnchorToneAdjustment, type ToneAnchorEvidence, type ToneScope } from '../toneMatch';
import devResults from './hardwareToneCutoutResults.json';

type RGB = readonly [number, number, number];
type Transform = { scale: number; translateX: number; translateY: number };
type FixRow = { path: string; output: string | null; anchorAdjustment?: AnchorToneAdjustment; operations?: {
  exposureEv: number; whiteBalanceLinearGains: RGB; transform: Transform;
} | null; newClippedPixels?: number };
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

const cohorts = [
  { name: 'A', folder: 'lockers-1000', photos: devResults.sets.A.photos, sweep: false },
  { name: 'B', folder: 'mailboxes', photos: devResults.sets.B.photos, sweep: false },
  { name: 'C', folder: 'lockers-1000', photos: devResults.sets.C.photos, sweep: true },
] as const;
const cleanNames = new Set([
  '01-61362GY-A_f1.jpg', '02-62362TN-A_f.jpg', '07-51365GY-A_f.jpg',
  '30-42368RO_f.jpg', '34-46368WF_f.jpg', '74-61368gy-u_f.jpg',
]);
const cleanMulti = { name: 'CleanMulti', folder: 'lockers-1000', sweep: false,
  photos: devResults.sets.A.photos.filter(row => cleanNames.has(row.photo)) } as const;
if (cleanMulti.photos.length !== cleanNames.size) throw new Error('Missing named CleanMulti inputs');

// Apply a fixed, balanced camera-drift sequence in filename order. The outline and colourway have no bearing on its value.
const evSequence = [-0.45, 0.44, -0.31, 0.34, 0.07, -0.12, 0.25, -0.50, 0.40, -0.20, 0.06];
const redSequence = [0.91, 1.09, 1.05, 0.94, 1.02, 0.97, 1.08, 0.90, 0.93, 1.06, 1.01];
const variants = ['default', 'whole-set', 'hardware'] as const;
const prototype = {
  A: { evMae: 0.175, evMax: 0.441, deP50: 1.63, deP90: 6.39, lightnessMae: 3.52, lightnessMax: 7.07, hueMax: 1.82, newClippedPixels: 0, controlsFullAbstained: 0, unexpectedAbstained: 0 },
  B: { evMae: 0.184, evMax: 0.482, deP50: 2.33, deP90: 6.11, lightnessMae: 2.72, lightnessMax: 7.10, hueMax: 3.57, newClippedPixels: 0, controlsFullAbstained: 3, controlsExposureAbstained: 4, unexpectedAbstained: 0 },
  C: { evMae: 0.136, evMax: 0.216, deP50: 2.21, deP90: 3.21, lightnessMae: 2.11, lightnessMax: 3.41, hueMax: 3.21, newClippedPixels: 0, controlsFullAbstained: 0, unexpectedAbstained: 0 },
};

async function decode(path: string): Promise<DecodedSource> {
  const result = decodeSource(await readFile(safeToneDevPath(path)));
  if (!result.ok) throw new Error(path + ': ' + result.reason);
  return result.source;
}

function quantile(sorted: readonly number[], q: number) {
  const at = (sorted.length - 1) * q, lower = Math.floor(at);
  return sorted[lower]! + (at - lower) * (sorted[Math.ceil(at)]! - sorted[lower]!);
}

const mean = (values: readonly number[]) => values.reduce((total, value) => total + value, 0) / values.length;
const rgbMap = (fn: (c: 0 | 1 | 2) => number): RGB => [fn(0), fn(1), fn(2)];
const lab = (rgb: RGB) => srgb8ToLab(...rgb);

function pixelFromTransform(transform: Transform | undefined, width: number, i: number, out: DecodedSource) {
  if (!transform) return i;
  const x = i % width, y = (i - x) / width;
  const sx = Math.max(0, Math.min(out.width - 1, Math.floor((x + 0.5) * transform.scale + transform.translateX)));
  const sy = Math.max(0, Math.min(out.height - 1, Math.floor((y + 0.5) * transform.scale + transform.translateY)));
  return sy * out.width + sx;
}

function bodyLab(source: DecodedSource, interior: Uint8Array, originalWidth: number, transform?: Transform) {
  const colours = [[], [], []] as number[][];
  for (let i = 0; i < interior.length; i += 19) {
    if (!interior[i]) continue;
    const p = pixelFromTransform(transform, originalWidth, i, source);
    for (let c = 0; c < 3; c++) colours[c]!.push(source.rgba[p * 4 + c]!);
  }
  if (!colours[0]!.length) throw new Error('No truth interior pixels');
  return lab(rgbMap(c => median(colours[c]!)));
}

function hueDelta(a: ReturnType<typeof lab>, b: ReturnType<typeof lab>) {
  if (Math.hypot(a.a, a.b) < 12) return null;
  return Math.acos(Math.min(1, Math.max(-1, Math.cos(Math.atan2(a.b, a.a) - Math.atan2(b.b, b.a))))) * 180 / Math.PI;
}

const [fixtureDir, outputDir, ...options] = process.argv.slice(2);
if (!fixtureDir || !outputDir) throw new Error('Provide the SMB dev photo root and a fresh output directory');
if (options.some(option => option !== '--hardware-only' && option !== '--clean-multi')) throw new Error('Invalid proof option');
const fixtures = await toneDevDirectory(fixtureDir, 'smb');
const root = await toneDevOutput(outputDir);
await mkdir(root);

for (const cohort of options.includes('--clean-multi') ? [...cohorts, cleanMulti] : cohorts) {
  const folder = await toneDevDirectory(join(fixtures, cohort.folder), cohort.folder);
  const undrifted = cohort.name === 'CleanMulti';
  const base = join(root, cohort.name), input = join(base, 'drifted'), clean = join(base, 'clean');
  await mkdir(input, { recursive: true });
  await mkdir(clean);
  const files = new Map<string, { source: string; ev: number; wb: RGB; driftedSha256: string;
    before: DecodedSource; truth: DecodedSource; interior: Uint8Array; alpha: Uint8Array; control: boolean }>();
  for (const [index, { photo: filename, isControl, drift }] of cohort.photos.entries()) {
    const original = await decode(await toneDevFile(folder, filename));
    const { width, height } = original;
    const { alpha } = cutout(original);
    const interior = erode(Uint8Array.from(alpha, value => Number(value >= 248)), width, height, 8);
    const red = undrifted ? 1 : redSequence[index]!;
    const wb: RGB = [red, 1, 2 - red];
    // Preserve Set C's defining property when a positive camera offset would clip the 236 sweep.
    const sweepHeadroom = Math.log2(SRGB8_TO_LINEAR[250]! / (SRGB8_TO_LINEAR[236]! * Math.max(...wb)));
    const ev = undrifted ? 0 : cohort.sweep ? Math.min(evSequence[index]!, sweepHeadroom) : evSequence[index]!;
    const source = { ...original, rgba: original.rgba.slice() };
    const drifted = { ...source, rgba: source.rgba.slice() };
    for (let p = 0; p < alpha.length; p++) {
      const w = alpha[p]! / 255;
      for (let c = 0; c < 3; c++) {
        const i = p * 4 + c;
        const old = SRGB8_TO_LINEAR[original.rgba[i]!]!;
        const backdrop = cohort.sweep ? SRGB8_TO_LINEAR[236]! : old;
        const truth = old * w + backdrop * (1 - w);
        source.rgba[i] = encodeLinear(truth);
        const gain = 2 ** ev * wb[c]!;
        drifted.rgba[i] = encodeLinear(cohort.sweep ? truth * gain : truth * (1 - w + w * gain));
      }
    }
    const path = filename.replace(/\.[^.]+$/u, '.png');
    await writeFile(join(clean, path), encodeRgba8Png({ width, height, data: source.rgba }));
    const driftedPng = encodeRgba8Png({ width, height, data: drifted.rgba });
    const driftedSha256 = sha256(driftedPng);
    if (!undrifted && driftedSha256 !== drift.sha256) throw new Error('Development proof bytes changed for ' + filename);
    await writeFile(join(input, path), driftedPng);
    files.set(path, { source: filename, ev, wb, driftedSha256, before: drifted, truth: source,
      interior, alpha, control: isControl });
  }

  const metrics: Record<string, unknown> = undrifted ? {} : { prototypeAnchorOnly: prototype[cohort.name] };
  const sheet: Record<string, unknown>[] = [];
  for (const variant of variants) {
    if ((options.includes('--hardware-only') && variant !== 'hardware') || (undrifted && variant === 'whole-set')) continue;
    const reportDir = join(base, variant + '-report'), out = join(base, variant);
    const scope: ToneScope = variant === 'whole-set' ? 'whole-set' : 'product-groups';
    const reportPath = join(reportDir, 'report.json');
    const started = performance.now();
    const result = await reportCatalogue(input, reportDir, { width: 1000, height: 1000, margin: 0.075 }, scope, variant === 'hardware');
    const reportMs = performance.now() - started;
    if (result.errors) throw new Error(variant + ' report errors: ' + result.errors);
    const fixed = await fixCatalogue(reportPath, out);
    const fixMs = performance.now() - started - reportMs;
    if (fixed.fixed !== files.size) throw new Error(variant + ' withheld ' + fixed.withheld + ' images');
    const manifest = JSON.parse(await readFile(join(out, 'manifest.json'), 'utf8')) as { rows: FixRow[] };
    const report = JSON.parse(await readFile(reportPath, 'utf8')) as { rows: { path: string; anchorEvidence?: ToneAnchorEvidence }[] };
    const timings = JSON.parse(await readFile(join(reportDir, 'performance.json'), 'utf8')) as { images: { anchorAnalysisMs?: number }[] };
    const anchorTimes = timings.images.flatMap(row => row.anchorAnalysisMs ?? []).sort((a, b) => a - b);
    const rows = [];
    for (const row of manifest.rows) {
      const source = files.get(row.path)!;
      const outputPath = await toneDevImage(out, row.output!);
      const output = await decode(outputPath);
      const tone = row.anchorAdjustment;
      const gains = tone?.wbGains ?? row.operations?.whiteBalanceLinearGains ?? [1, 1, 1];
      const ev = tone?.exposureEv ?? row.operations?.exposureEv ?? 0;
      const observed = bodyLab(output, source.interior, source.truth.width, row.operations?.transform);
      const cleanLab = bodyLab(source.truth, source.interior, source.truth.width);
      const driftLab = bodyLab(source.before, source.interior, source.truth.width);
      const neutralDrift = rgbMap(c => 0.45 * source.wb[c] * 2 ** source.ev);
      const neutral = variant === 'hardware'
        ? rgbMap(c => buildToneChannelLuts({ wbGains: gains, exposureEv: ev })[c][encodeLinear(neutralDrift[c])]!)
        : rgbMap(c => encodeLinear(neutralDrift[c] * gains[c] * 2 ** ev));
      let newClippedPixels = 0, exteriorChanged = 0, alphaChanged = 0;
      for (let i = 0; i < source.interior.length; i++) {
        const checkExterior = variant === 'hardware' && !cohort.sweep && !source.alpha[i];
        if (variant !== 'hardware' && !source.interior[i]) continue;
        const p = i * 4, q = pixelFromTransform(row.operations?.transform, source.before.width, i, output) * 4;
        const before = source.before.rgba, after = output.rgba;
        if (source.interior[i] && Math.max(before[p]!, before[p + 1]!, before[p + 2]!) < 255
          && Math.max(after[q]!, after[q + 1]!, after[q + 2]!) === 255) newClippedPixels++;
        if (checkExterior && (before[p] !== after[q] || before[p + 1] !== after[q + 1] || before[p + 2] !== after[q + 2])) exteriorChanged++;
        if (variant === 'hardware' && before[p + 3] !== after[q + 3]) alphaChanged++;
      }
      let ablation: { wbOnlyLightnessError: number; exposureOnlyLightnessError: number; wbOnlyHueError: number | null; exposureOnlyHueError: number | null } | undefined;
      if (tone) {
        const matte = cutout(source.before), measurement = measure(source.before, matte);
        const onlyWb = renderHardwareTone(source.before, matte, measurement, { ...tone, expSources: [], exposureEv: 0 });
        const onlyExposure = renderHardwareTone(source.before, matte, measurement, { ...tone, wbSource: [], wbGains: [1, 1, 1] });
        const wbLab = bodyLab({ ...source.before, rgba: onlyWb }, source.interior, source.truth.width);
        const expLab = bodyLab({ ...source.before, rgba: onlyExposure }, source.interior, source.truth.width);
        ablation = { wbOnlyLightnessError: Math.abs(wbLab.l - cleanLab.l), exposureOnlyLightnessError: Math.abs(expLab.l - cleanLab.l),
          wbOnlyHueError: hueDelta(cleanLab, wbLab), exposureOnlyHueError: hueDelta(cleanLab, expLab) };
      }
      const evidence = report.rows.find(item => item.path === row.path)?.anchorEvidence;
      const entry = { path: row.path, source: source.source, output: row.output, variant, control: source.control, sourceEv: source.ev,
        sourceWidth: source.before.width, sourceHeight: source.before.height,
        sourceWb: source.wb, appliedEv: ev, wbGains: gains, evResidual: source.ev + ev,
        bodyLightnessError: Math.abs(observed.l - cleanLab.l), driftLightnessError: Math.abs(driftLab.l - cleanLab.l),
        hueErrorDegrees: hueDelta(cleanLab, observed), driftHueErrorDegrees: hueDelta(cleanLab, driftLab),
        neutral, newClippedPixels, exteriorChanged, alphaChanged, evidence, adjustment: tone, ablation,
        nativeClippingReceipt: row.newClippedPixels, driftedSha256: source.driftedSha256,
        outputSha256: sha256(await readFile(outputPath)) };
      rows.push(entry);
      sheet.push(entry);
    }
    const scored = rows.filter(row => !row.control);
    const evTarget = median(scored.map(row => row.evResidual));
    const evErrors = scored.map(row => Math.abs(row.evResidual - evTarget));
    const neutralLab = lab(rgbMap(c => median(scored.map(row => row.neutral[c]))));
    const distances = scored.map(row => deltaE2000Lab(lab(row.neutral), neutralLab)).sort((a, b) => a - b);
    metrics[variant] = {
      evMae: mean(evErrors), evMax: Math.max(...evErrors),
      deP50: quantile(distances, 0.5), deP90: quantile(distances, 0.9),
      lightnessMae: mean(rows.map(row => row.bodyLightnessError)), lightnessMax: Math.max(...rows.map(row => row.bodyLightnessError)),
      hueMax: Math.max(0, ...rows.flatMap(row => row.hueErrorDegrees ?? [])),
      newClippedPixels: rows.reduce((sum, row) => sum + row.newClippedPixels, 0),
      exteriorChanged: rows.reduce((sum, row) => sum + row.exteriorChanged, 0),
      alphaChanged: rows.reduce((sum, row) => sum + row.alphaChanged, 0),
      nativeClippingReceipt: rows.reduce((sum, row) => sum + (row.nativeClippingReceipt ?? 0), 0),
      controlsFullAbstained: rows.filter(row => row.control && row.adjustment?.abstained).length,
      controlsExposureAbstained: rows.filter(row => row.control && row.adjustment?.exposureStatus === 'abstained').length,
      unexpectedAbstained: rows.filter(row => !row.control && row.adjustment?.abstained).length,
      exposureAbstained: rows.filter(row => row.adjustment?.exposureStatus === 'abstained').length,
      wbAbstained: rows.filter(row => row.adjustment?.wbStatus === 'abstained').length,
      neutralHardwareAnchoredCount: rows.filter(row => row.evidence?.anchors.some(anchor => anchor.kind === 'neutral-hardware')).length,
      neutralHardwareEligibleCount: rows.filter(row => row.evidence?.anchors.some(anchor => anchor.kind === 'neutral-hardware' && anchor.canExp)).length,
      neutralHardwareMatchedCount: rows.filter(row => row.adjustment?.expSources.includes('neutral-hardware')).length,
      ...(anchorTimes.length ? { anchorMsP50: quantile(anchorTimes, 0.5), anchorMsP90: quantile(anchorTimes, 0.9) } : {}),
      reportMs, fixMs,
    };
  }
  await writeFile(join(base, 'comparison.json'), JSON.stringify({ metrics, rows: sheet }, null, 2) + '\n');
  process.stdout.write(cohort.name + ' ' + JSON.stringify(metrics) + '\n');
}
