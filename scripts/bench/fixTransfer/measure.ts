// Hand-run (in no gate): npx vite-node scripts/bench/fixTransfer/measure.ts [label]
// Tests whether tone settings calibrated on one faulted photo (within Delta E 2 of truth) transfer
// to other photos with the same fault at varying strength (app checks pass and Delta E <= 3).
// Uses only scenes generated in code (scripts/laneCheck/photoScenes.mjs); writes numbers only to
// .tmp/bench/fixTransfer/<label>.json without replacing an existing file.
import { existsSync, linkSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { localMethodCatalog, localMethodIdentity } from '@/lib/automation/generalImage/methodLocalCatalog';
import { applyOperationsPreviewRgba } from '@/lib/automation/generalImage/methodLocalOperations';
import { runLocalMethod, type LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import { deltaE2000Lab, linearRgbToLab, srgb8ToLab, type CieLab } from '@/lib/marketplace/color';
import { BACKDROPS, drawScene, LIN, REFUSED, SCENE_NAMES, toSrgb } from '../../laneCheck/photoScenes.mjs';

const OVERALL_PASS_RATE = 0.90;
const GROUP_PASS_RATE = 0.80;
const CALIBRATION_DELTA_E_BAR = 2.0;
const TRANSFER_DELTA_E_BAR = 3.0;
const SCENE_SCALE = 1; // 512x512 runs all Look checks directly without deferred-review deferral.
const TARGETS_PER_GROUP = 10; // 1 calibration + 10 transfer targets per group = 50 evaluated transfer pictures.

type FaultGroupName = 'too-dark' | 'too-bright-clipped' | 'colour-cast' | 'low-contrast' | 'uneven-light';

interface BaseScene {
  readonly sceneName: string;
  readonly backdrop: keyof typeof BACKDROPS;
  readonly w: number;
  readonly h: number;
  readonly d: Uint8Array;
  readonly cover: Float32Array;
  readonly fg: Float32Array;
  readonly interiorIdx: Int32Array;
  readonly truthLab: readonly CieLab[];
}

interface ToneParams {
  exposureMilliEv: number;
  temperaturePermille: number;
  tintPermille: number;
  brightnessPermille: number;
  contrastPermille: number;
  shadowsPermille: number;
  highlightsPermille: number;
  vignettePermille: number;
}

function clamp8(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function zeroParams(): ToneParams {
  return {
    exposureMilliEv: 0,
    temperaturePermille: 0,
    tintPermille: 0,
    brightnessPermille: 0,
    contrastPermille: 0,
    shadowsPermille: 0,
    highlightsPermille: 0,
    vignettePermille: 0,
  };
}

function paramsToOperations(p: ToneParams): CreativeAssignmentOperationValueV1[] {
  const ops: CreativeAssignmentOperationValueV1[] = [];
  if (p.temperaturePermille !== 0 || p.tintPermille !== 0) {
    ops.push({ kind: 'temperature', temperaturePermille: Math.round(p.temperaturePermille), tintPermille: Math.round(p.tintPermille) });
  }
  if (p.exposureMilliEv !== 0) {
    ops.push({ kind: 'exposure', exposureMilliEv: Math.round(p.exposureMilliEv) });
  }
  if (p.brightnessPermille !== 0 || p.contrastPermille !== 0) {
    ops.push({ kind: 'brightness-contrast', brightnessPermille: Math.round(p.brightnessPermille), contrastPermille: Math.round(p.contrastPermille) });
  }
  if (p.shadowsPermille !== 0 || p.highlightsPermille !== 0) {
    ops.push({ kind: 'shadows-highlights', shadowsPermille: Math.round(p.shadowsPermille), highlightsPermille: Math.round(p.highlightsPermille) });
  }
  if (p.vignettePermille !== 0) {
    ops.push({ kind: 'vignette', vignettePermille: Math.round(p.vignettePermille) });
  }
  return ops;
}

async function buildOwnLook(width: number, height: number): Promise<GeneralImageMethodDefinition> {
  const catalog = await localMethodCatalog();
  return {
    schema: 'general-image-method-v6',
    name: 'E6 Fix Transfer Look',
    purpose: 'Synthetic fix transfer measurement',
    appliesWhen: 'One whole product',
    excludes: 'Multiple products',
    guidance: '',
    parameters: [],
    referenceSlots: [],
    artifact: {
      kind: 'recipe',
      execution: 'device-local',
      capabilityRevision: catalog.revision,
      referenceProfileDigest: null,
      targetProfile: {
        width,
        height,
        background: '#ffffff',
        tone: { mode: 'preserve' },
        shadow: 'keep',
      },
      limits: catalog.limits,
      helpers: [
        { ...await localMethodIdentity('subject-evidence'), policy: 'plain-or-admitted-matte' },
        { ...await localMethodIdentity('frame-subject'), margin: 0.21 },
        { ...await localMethodIdentity('background-fill'), mode: 'plain-or-admitted-matte' },
        { ...await localMethodIdentity('shadow'), preserve: true },
      ],
      recipe: { id: 'e6', name: 'E6', description: 'E6', loop: 'product-cleanup', tags: [], steps: [{ type: 'fit-to-window' }] },
      checks: [
        { ...await localMethodIdentity('subject-position'), scope: 'subject', unit: 'fraction', required: true, tolerance: 0.025 },
        { ...await localMethodIdentity('subject-fill'), scope: 'subject', unit: 'fraction', required: true, tolerance: 0.04 },
        { ...await localMethodIdentity('background-evenness'), scope: 'background', unit: 'channel-rms', required: true, maximum: 4 },
        { ...await localMethodIdentity('background-residual'), scope: 'background', unit: 'channel-rms', required: true, maximum: 8 },
        { ...await localMethodIdentity('source-preservation'), scope: 'subject', unit: 'fraction', required: true, maximum: 0 },
        { ...await localMethodIdentity('output-size'), scope: 'output', unit: 'pixels', required: true },
      ],
      onCheckFailure: 'needs-check',
      maxEnlargement: 1.25,
    },
  };
}

function makeSource(rgba: Uint8Array, w: number, h: number, identity: string): LocalMethodSource {
  return {
    width: w,
    height: h,
    rgba,
    identity,
    revision: '1',
    decoder: 'test-srgb',
    orientation: 1,
    profile: 'srgb',
  };
}

/** Collects interior product pixels (cover >= 0.99, stride 2) and their ground-truth CIELAB values. */
function buildBaseScene(sceneName: string, backdrop: keyof typeof BACKDROPS): BaseScene {
  const drawn = drawScene(sceneName, backdrop, SCENE_SCALE);
  const { w, h, d, truth } = drawn;
  const indices: number[] = [];
  const truthLab: CieLab[] = [];
  for (let y = 0; y < h; y += 2) {
    for (let x = 0; x < w; x += 2) {
      const i = y * w + x;
      if (truth.cover[i]! < 0.99) continue;
      indices.push(i);
      truthLab.push(linearRgbToLab(truth.fg[i * 3]!, truth.fg[i * 3 + 1]!, truth.fg[i * 3 + 2]!));
    }
  }
  return { sceneName, backdrop, w, h, d, cover: truth.cover, fg: truth.fg, interiorIdx: Int32Array.from(indices), truthLab };
}

/** Mean CIEDE2000 over sampled interior product pixels on a source-aligned RGBA buffer. */
function productMeanDeltaE(rgba: Uint8Array, base: BaseScene, stride = 1): number {
  let sum = 0;
  let count = 0;
  const idx = base.interiorIdx;
  const labs = base.truthLab;
  for (let k = 0; k < idx.length; k += stride) {
    const p = idx[k]! * 4;
    const sample = srgb8ToLab(rgba[p]!, rgba[p + 1]!, rgba[p + 2]!);
    sum += deltaE2000Lab(labs[k]!, sample);
    count += 1;
  }
  return count > 0 ? sum / count : 999;
}

/** Mean CIEDE2000 over interior product pixels projected through the Look's placement transform onto the rendered output. */
function renderedProductMeanDeltaE(
  preview: { readonly width: number; readonly height: number; readonly rgba: Uint8Array },
  transform: { readonly scale: number; readonly translateX: number; readonly translateY: number },
  base: BaseScene,
): number {
  let sum = 0;
  let count = 0;
  const { w, interiorIdx, truthLab } = base;
  const { width: pw, height: ph, rgba } = preview;
  const { scale, translateX, translateY } = transform;
  for (let k = 0; k < interiorIdx.length; k += 1) {
    const i = interiorIdx[k]!;
    const sx = i % w;
    const sy = (i - sx) / w;
    const px = Math.round((sx + 0.5) * scale + translateX - 0.5);
    const py = Math.round((sy + 0.5) * scale + translateY - 0.5);
    if (px < 0 || py < 0 || px >= pw || py >= ph) continue;
    const o = (py * pw + px) * 4;
    sum += deltaE2000Lab(truthLab[k]!, srgb8ToLab(rgba[o]!, rgba[o + 1]!, rgba[o + 2]!));
    count += 1;
  }
  return count > 0 ? sum / count : 999;
}

/** Applies a camera/lighting fault to a synthetic scene photo. */
function applyFault(base: BaseScene, group: FaultGroupName, variant: number): { rgba: Uint8Array; strength: string } {
  const { w, h, d } = base;
  const out = new Uint8Array(d.length);
  if (group === 'too-dark') {
    const evs = [-1.00, -0.45, -0.60, -0.75, -0.85, -0.95, -1.05, -1.20, -1.35, -1.50, -1.70];
    const ev = evs[variant]!;
    const gain = 2 ** ev;
    for (let i = 0; i < w * h; i += 1) {
      const p = i * 4;
      for (let c = 0; c < 3; c += 1) out[p + c] = clamp8(toSrgb(LIN[d[p + c]!]! * gain));
      out[p + 3] = 255;
    }
    return { rgba: out, strength: `${ev.toFixed(2)} EV` };
  }
  if (group === 'too-bright-clipped') {
    const evs = [0.90, 0.35, 0.50, 0.65, 0.80, 0.95, 1.10, 1.25, 1.40, 1.60, 1.80];
    const ev = evs[variant]!;
    const gain = 2 ** ev;
    for (let i = 0; i < w * h; i += 1) {
      const p = i * 4;
      for (let c = 0; c < 3; c += 1) out[p + c] = clamp8(toSrgb(Math.min(1, LIN[d[p + c]!]! * gain)));
      out[p + 3] = 255;
    }
    return { rgba: out, strength: `+${ev.toFixed(2)} EV` };
  }
  if (group === 'colour-cast') {
    const strengths = [1.00, 0.35, 0.50, 0.65, 0.80, 0.95, 1.10, 1.25, 1.40, 1.60, 1.80];
    const s = strengths[variant]!;
    const gains = [1 + 0.22 * s, 1 - 0.02 * s, Math.max(0.42, 1 - 0.22 * s)] as const;
    for (let i = 0; i < w * h; i += 1) {
      const p = i * 4;
      for (let c = 0; c < 3; c += 1) out[p + c] = clamp8(toSrgb(Math.min(1, LIN[d[p + c]!]! * gains[c]!)));
      out[p + 3] = 255;
    }
    return { rgba: out, strength: `warm x${s.toFixed(2)}` };
  }
  if (group === 'low-contrast') {
    const factors = [0.60, 0.84, 0.78, 0.72, 0.66, 0.60, 0.55, 0.50, 0.44, 0.38, 0.32];
    const factor = factors[variant]!;
    const lift = (1 - factor) * 0.10;
    for (let i = 0; i < w * h; i += 1) {
      const p = i * 4;
      for (let c = 0; c < 3; c += 1) {
        const s = d[p + c]! / 255;
        const v = clamp(0.5 + (s - 0.5) * factor + lift, 0, 1);
        out[p + c] = Math.round(v * 255);
      }
      out[p + 3] = 255;
    }
    return { rgba: out, strength: `contrast x${factor.toFixed(2)}` };
  }
  // uneven-light: linear spatial gradient across the frame with varying slope, mean gain and angle.
  const specs: ReadonlyArray<readonly [number, number, number]> = [
    [0.85, 0.55, 0],            // photo 0 (calibration)
    [0.95, 0.25, 0],
    [0.90, 0.35, Math.PI / 6],
    [0.88, 0.45, -Math.PI / 4],
    [0.85, 0.55, Math.PI / 2],
    [0.82, 0.65, Math.PI],
    [0.80, 0.75, 0],
    [0.78, 0.85, Math.PI / 4],
    [0.75, 0.95, -Math.PI / 3],
    [0.92, 0.60, (3 * Math.PI) / 4],
    [0.72, 0.80, -Math.PI / 2],
  ];
  const [centerGain, slope, angle] = specs[variant]!;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  for (let y = 0; y < h; y += 1) {
    const ny = y / h - 0.5;
    for (let x = 0; x < w; x += 1) {
      const nx = x / w - 0.5;
      const gain = Math.max(0.05, centerGain + slope * (nx * cos + ny * sin));
      const p = (y * w + x) * 4;
      for (let c = 0; c < 3; c += 1) out[p + c] = clamp8(toSrgb(Math.min(1, LIN[d[p + c]!]! * gain)));
      out[p + 3] = 255;
    }
  }
  return { rgba: out, strength: `gain ${centerGain.toFixed(2)} slope ${slope.toFixed(2)} ang ${Math.round((angle * 180) / Math.PI)}deg` };
}

/** Coordinate-descent calibration on photo 0 using the app's exact tone operations to minimize product Delta E. */
function calibrateOnFirstPhoto(faultedRgba: Uint8Array, base: BaseScene, group: FaultGroupName): {
  ops: CreativeAssignmentOperationValueV1[];
  params: ToneParams;
  deltaE: number;
} {
  const axes: ReadonlyArray<{ key: keyof ToneParams; lo: number; hi: number; initStep: number }> =
    group === 'too-dark'
      ? [{ key: 'exposureMilliEv', lo: -2000, hi: 2000, initStep: 400 }]
      : group === 'too-bright-clipped'
        ? [
            { key: 'exposureMilliEv', lo: -2000, hi: 2000, initStep: 400 },
            { key: 'highlightsPermille', lo: -1000, hi: 1000, initStep: 250 },
            { key: 'shadowsPermille', lo: -1000, hi: 1000, initStep: 250 },
          ]
        : group === 'colour-cast'
          ? [
              { key: 'temperaturePermille', lo: -1000, hi: 1000, initStep: 300 },
              { key: 'tintPermille', lo: -1000, hi: 1000, initStep: 200 },
              { key: 'exposureMilliEv', lo: -1000, hi: 1000, initStep: 200 },
            ]
          : group === 'low-contrast'
            ? [
                { key: 'contrastPermille', lo: -1000, hi: 1000, initStep: 250 },
                { key: 'brightnessPermille', lo: -1000, hi: 1000, initStep: 250 },
                { key: 'exposureMilliEv', lo: -1000, hi: 1000, initStep: 200 },
              ]
            : [
                { key: 'exposureMilliEv', lo: -2000, hi: 2000, initStep: 400 },
                { key: 'brightnessPermille', lo: -1000, hi: 1000, initStep: 250 },
                { key: 'contrastPermille', lo: -1000, hi: 1000, initStep: 250 },
                { key: 'shadowsPermille', lo: -1000, hi: 1000, initStep: 250 },
                { key: 'highlightsPermille', lo: -1000, hi: 1000, initStep: 250 },
                { key: 'vignettePermille', lo: -1000, hi: 1000, initStep: 250 },
              ];

  const evalParams = (p: ToneParams, stride: number) => {
    const fixed = applyOperationsPreviewRgba(faultedRgba, base.w, base.h, paramsToOperations(p));
    return productMeanDeltaE(fixed, base, stride);
  };

  const best = zeroParams();
  let bestScore = evalParams(best, 8);

  for (let round = 0; round < 7; round += 1) {
    const scale = 0.5 ** round;
    const stride = round < 4 ? 8 : 2;
    if (round === 4) bestScore = evalParams(best, stride);
    let improved = true;
    while (improved) {
      improved = false;
      for (const axis of axes) {
        const step = Math.max(10, Math.round(axis.initStep * scale));
        for (const dir of [-1, 1] as const) {
          const nextVal = clamp(best[axis.key] + dir * step, axis.lo, axis.hi);
          if (nextVal === best[axis.key]) continue;
          const candidate: ToneParams = { ...best, [axis.key]: nextVal };
          const score = evalParams(candidate, stride);
          if (score + 1e-4 < bestScore) {
            best[axis.key] = nextVal;
            bestScore = score;
            improved = true;
          }
        }
      }
    }
  }

  const ops = paramsToOperations(best);
  const fullDeltaE = productMeanDeltaE(applyOperationsPreviewRgba(faultedRgba, base.w, base.h, ops), base, 1);
  return { ops, params: best, deltaE: fullDeltaE };
}

function parseLabel(argv: readonly string[]): string {
  const flag = argv.indexOf('--label');
  const label = flag >= 0 ? argv[flag + 1] ?? 'run' : argv[0] ?? 'run';
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(label) || label.includes('..') || REFUSED.test(label)) {
    console.error(`measure.ts: invalid label "${label}" (use letters, digits, dot, dash, underscore; no held-out names)`);
    process.exit(2);
  }
  return label;
}

function writeReceiptAtomic(outFile: string, payload: unknown): void {
  const resolved = resolve(outFile);
  if (REFUSED.test(outFile) || REFUSED.test(resolved)) {
    throw new Error(`measure.ts: refusing held-out output path "${outFile}"`);
  }
  if (existsSync(outFile)) {
    console.error(`measure.ts: ${outFile} already exists; use a new label or remove it first`);
    process.exit(2);
  }
  mkdirSync(join(outFile, '..'), { recursive: true });
  const tmpFile = `${outFile}.${process.pid}.tmp`;
  writeFileSync(tmpFile, `${JSON.stringify(payload, null, 2)}\n`, { flag: 'wx' });
  try { linkSync(tmpFile, outFile); } finally { unlinkSync(tmpFile); }
}

async function main(): Promise<void> {
  const label = parseLabel(process.argv.slice(2));
  const outFile = `.tmp/bench/fixTransfer/${label}.json`;
  if (existsSync(outFile)) {
    console.error(`measure.ts: ${outFile} already exists; use a new label or remove it first`);
    process.exit(2);
  }

  const size = 512 * SCENE_SCALE;
  const look = await buildOwnLook(size, size);

  // Select synthetic (scene, backdrop) bases whose unfaulted render passes runLocalMethod cleanly.
  const passingBases: BaseScene[] = [];
  const backdrops = Object.keys(BACKDROPS) as Array<keyof typeof BACKDROPS>;
  for (const backdrop of backdrops) {
    for (const sceneName of SCENE_NAMES) {
      const base = buildBaseScene(sceneName, backdrop);
      const res = await runLocalMethod(look, makeSource(base.d, base.w, base.h, `base-${sceneName}-${backdrop}`));
      if (res.status === 'checks-passed') passingBases.push(base);
    }
  }
  if (passingBases.length < TARGETS_PER_GROUP + 1) {
    throw new Error(`Expected at least ${TARGETS_PER_GROUP + 1} passing base scenes, found ${passingBases.length}`);
  }

  const groups: readonly FaultGroupName[] = ['too-dark', 'too-bright-clipped', 'colour-cast', 'low-contrast', 'uneven-light'];
  const groupReports: Array<Record<string, unknown>> = [];
  let totalEvaluated = 0;
  let totalRight = 0;

  for (let g = 0; g < groups.length; g += 1) {
    const group = groups[g]!;
    // Pick 11 distinct passing scenes per group (shifted per group so scenes vary across groups).
    const picked = Array.from({ length: TARGETS_PER_GROUP + 1 }, (_, i) => passingBases[(g * 7 + i * 3) % passingBases.length]!);

    const calBase = picked[0]!;
    const calFault = applyFault(calBase, group, 0);
    const calibrated = calibrateOnFirstPhoto(calFault.rgba, calBase, group);
    const calFixedRgba = applyOperationsPreviewRgba(calFault.rgba, calBase.w, calBase.h, calibrated.ops);
    const calRun = await runLocalMethod(look, makeSource(calFixedRgba, calBase.w, calBase.h, `${group}-cal`));
    const calRenderedDe = calRun.status === 'checks-passed'
      ? renderedProductMeanDeltaE(calRun.candidate.preview, calRun.candidate.transform, calBase)
      : calibrated.deltaE;

    const rows: Array<Record<string, unknown>> = [];
    let groupRight = 0;
    let groupChecksPassed = 0;
    let groupDeltaEPass = 0;

    for (let i = 1; i <= TARGETS_PER_GROUP; i += 1) {
      const base = picked[i]!;
      const fault = applyFault(base, group, i);
      const fixedRgba = applyOperationsPreviewRgba(fault.rgba, base.w, base.h, calibrated.ops);
      const fixedSourceDe = productMeanDeltaE(fixedRgba, base, 1);
      const run = await runLocalMethod(look, makeSource(fixedRgba, base.w, base.h, `${group}-${i}`));
      const checksPassed = run.status === 'checks-passed';
      const renderedDe = checksPassed
        ? renderedProductMeanDeltaE(run.candidate.preview, run.candidate.transform, base)
        : fixedSourceDe;
      const withinDeltaE = renderedDe <= TRANSFER_DELTA_E_BAR;
      const right = checksPassed && withinDeltaE;
      if (checksPassed) groupChecksPassed += 1;
      if (withinDeltaE) groupDeltaEPass += 1;
      if (right) groupRight += 1;

      rows.push({
        index: i,
        scene: base.sceneName,
        backdrop: base.backdrop,
        strength: fault.strength,
        checksPassed,
        failures: checksPassed ? [] : run.receipt.failures,
        fixedSourceDeltaE: Number(fixedSourceDe.toFixed(3)),
        renderedDeltaE: Number(renderedDe.toFixed(3)),
        right,
      });
    }

    totalEvaluated += TARGETS_PER_GROUP;
    totalRight += groupRight;
    const groupRate = groupRight / TARGETS_PER_GROUP;
    groupReports.push({
      group,
      calibration: {
        scene: calBase.sceneName,
        backdrop: calBase.backdrop,
        strength: calFault.strength,
        operations: calibrated.ops,
        sourceDeltaE: Number(calibrated.deltaE.toFixed(3)),
        renderedDeltaE: Number(calRenderedDe.toFixed(3)),
        withinCalibrationBar: calibrated.deltaE <= CALIBRATION_DELTA_E_BAR,
        checksPassed: calRun.status === 'checks-passed',
      },
      evaluated: TARGETS_PER_GROUP,
      right: groupRight,
      rate: Number(groupRate.toFixed(4)),
      checksPassedCount: groupChecksPassed,
      deltaEPassCount: groupDeltaEPass,
      passGroupBar: groupRate >= GROUP_PASS_RATE,
      items: rows,
    });
  }

  const overallRate = totalRight / totalEvaluated;
  const minGroupRate = Math.min(...groupReports.map(r => r.rate as number));
  const pass = totalEvaluated >= 50 && overallRate >= OVERALL_PASS_RATE && minGroupRate >= GROUP_PASS_RATE;

  const receipt = {
    label,
    experiment: 'E6-fixTransfer',
    bar: { overallRate: OVERALL_PASS_RATE, minEvaluated: 50, minGroupRate: GROUP_PASS_RATE, calibrationDeltaE: CALIBRATION_DELTA_E_BAR, transferDeltaE: TRANSFER_DELTA_E_BAR },
    passingBaseScenesPool: passingBases.length,
    evaluated: totalEvaluated,
    right: totalRight,
    overallRate: Number(overallRate.toFixed(4)),
    minGroupRate: Number(minGroupRate.toFixed(4)),
    pass,
    groups: groupReports,
  };

  writeReceiptAtomic(outFile, receipt);

  console.log(`E6 fixTransfer [${label}] total ${totalRight}/${totalEvaluated} (${(overallRate * 100).toFixed(1)}%, min group ${(minGroupRate * 100).toFixed(1)}%) -> ${pass ? 'PASS' : 'FAIL'} (bar >=90% overall, >=80% each group)`);
  for (const g of groupReports) {
    const cal = g.calibration as { sourceDeltaE: number; renderedDeltaE: number; withinCalibrationBar: boolean; checksPassed: boolean };
    console.log(`  ${String(g.group).padEnd(20)} ${g.right}/${g.evaluated} (${((g.rate as number) * 100).toFixed(0)}%) checksPass=${g.checksPassedCount}/${g.evaluated} dE<=3=${g.deltaEPassCount}/${g.evaluated} | cal dE=${cal.sourceDeltaE} (<=2:${cal.withinCalibrationBar}, checks:${cal.checksPassed})`);
  }
  console.log(`wrote ${outFile}`);
}

void main();
