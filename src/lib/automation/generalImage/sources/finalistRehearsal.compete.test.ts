import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  CandidateRankerFn, Layer, PartAtlas, Raster, ResolvedMatte, RgbCrop, RunSourceFn, Source,
} from '@/lib/automation/generalImage/layerProgramTypes';
import { computeRing } from '@/lib/automation/generalImage/matteExpr';
import { GeneralImageLayerSourceTransportError } from '@/lib/automation/generalImage/layerSourceProtocol';
import { observeFinalistRehearsal, type FinalistRehearsalEvent } from './finalistRehearsal';
import { proposeLayerCandidates, runLayerCompetition, type LayerCompetitionResult, type RunLayerCompetitionInput } from './compete';

// Every removal pair is forced into a signal tie, the way the worker process test turns verdicts into ties, so each case
// reaches the branch that the pairwise ranker decides on main.
const removalCompare = vi.hoisted(() => ({ decisions: [] as string[] }));
vi.mock('@/lib/automation/generalImage/sources/removalDraftSignals', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/generalImage/sources/removalDraftSignals')>();
  return {
    ...actual,
    compareRemovalDrafts: (...args: Parameters<typeof actual.compareRemovalDrafts>) => {
      removalCompare.decisions.push(actual.compareRemovalDrafts(...args).decidedBy);
      return { challengerWins: false, decidedBy: 'tie' as const };
    },
  };
});

// Off by default; the ink-guard case reports residual outer ink on the smooth (donor) draft only.
const outerInk = vi.hoisted(() => ({ smoothResidual: 0 }));
vi.mock('./outerMarkInk', async importOriginal => {
  const actual = await importOriginal<typeof import('./outerMarkInk')>();
  return {
    ...actual,
    measureOuterMarkInk: (...args: Parameters<typeof actual.measureOuterMarkInk>) => {
      const measured = actual.measureOuterMarkInk(...args);
      const after = args[1];
      const at = (x: number) => after.data[(120 * after.width + x) * 4]!;
      const smooth = Math.abs(at(150) - at(151)) <= 1 && Math.abs(at(151) - at(152)) <= 1 && Math.abs(at(152) - at(153)) <= 1;
      return outerInk.smoothResidual && smooth ? { ...measured, residualPixels: outerInk.smoothResidual } : measured;
    },
  };
});

const events: FinalistRehearsalEvent[] = [];
observeFinalistRehearsal(event => events.push(event));
afterEach(() => { events.length = 0; removalCompare.decisions.length = 0; outerInk.smoothResidual = 0; });

function rng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
function gaussian(next: () => number) {
  return Math.sqrt(-2 * Math.log(Math.max(1e-12, next()))) * Math.cos(2 * Math.PI * next());
}

const BAND = 4;
type Panel = { raster: Raster; truth: Raster; matte: ResolvedMatte };

/** A panel with `shade(x, y)` RGB, texture noise sigma, and an ink mark in `mark`. */
function panel(
  width: number, height: number, shade: (x: number, y: number) => readonly [number, number, number], sigma: number,
  mark: { x: number; y: number; width: number; height: number }, ink: readonly [number, number, number] = [200, 40, 40],
): Panel {
  const next = rng(7);
  const truth = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const noise = sigma * gaussian(next);
      const rgb = shade(x, y);
      const o = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) truth[o + c] = Math.max(0, Math.min(255, Math.round(rgb[c]! + noise)));
      truth[o + 3] = 255;
    }
  }
  const data = truth.slice();
  for (let y = mark.y; y < mark.y + mark.height; y++) {
    for (let x = mark.x; x < mark.x + mark.width; x++) data.set(ink, (y * width + x) * 4);
  }
  const roi = {
    x: Math.max(0, mark.x - BAND), y: Math.max(0, mark.y - BAND),
    width: Math.min(width, mark.x + mark.width + BAND) - Math.max(0, mark.x - BAND),
    height: Math.min(height, mark.y + mark.height + BAND) - Math.max(0, mark.y - BAND),
  };
  const alpha = new Uint8Array(roi.width * roi.height);
  for (let y = 0; y < roi.height; y++) {
    for (let x = 0; x < roi.width; x++) {
      const fx = roi.x + x, fy = roi.y + y;
      if (fx >= mark.x && fx < mark.x + mark.width && fy >= mark.y && fy < mark.y + mark.height) alpha[y * roi.width + x] = 255;
    }
  }
  return {
    raster: { width, height, data }, truth: { width, height, data: truth },
    matte: { roi, alpha, band: computeRing(alpha, roi.width, roi.height, BAND), reliable: true },
  };
}

const ramp = (x: number) => { const v = 70 + 120 * x / 319; return [v, v * 0.96, v * 0.9] as const; };
const MARK = { x: 140, y: 108, width: 40, height: 24 };

/** Least-squares plane through the crop's ring, per channel. */
function ringPlane(crop: RgbCrop, alpha: Uint8Array, band: Uint8Array) {
  const sums = [0, 0, 0, 0, 0, 0];
  const rhs = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < alpha.length; i++) {
    if (alpha[i] || band[i]! < 128) continue;
    const x = i % crop.width, y = Math.floor(i / crop.width);
    sums[0]! += 1; sums[1]! += x; sums[2]! += y; sums[3]! += x * x; sums[4]! += x * y; sums[5]! += y * y;
    for (let c = 0; c < 3; c++) {
      const v = crop.data[i * 4 + c]!;
      rhs[c]![0]! += v; rhs[c]![1]! += x * v; rhs[c]![2]! += y * v;
    }
  }
  const [n, sx, sy, sxx, sxy, syy] = sums as [number, number, number, number, number, number];
  const m = [[n, sx, sy], [sx, sxx, sxy], [sy, sxy, syy]];
  const solve = (b: number[]) => {
    const a = m.map((row, i) => [...row, b[i]!]);
    for (let col = 0; col < 3; col++) {
      let pivot = col;
      for (let r = col + 1; r < 3; r++) if (Math.abs(a[r]![col]!) > Math.abs(a[pivot]![col]!)) pivot = r;
      [a[col], a[pivot]] = [a[pivot]!, a[col]!];
      for (let r = 0; r < 3; r++) {
        if (r === col) continue;
        const f = a[r]![col]! / a[col]![col]!;
        for (let k = col; k < 4; k++) a[r]![k]! -= f * a[col]![k]!;
      }
    }
    return [a[0]![3]! / a[0]![0]!, a[1]![3]! / a[1]![1]!, a[2]![3]! / a[2]![2]!];
  };
  const coef = rhs.map(solve);
  return (x: number, y: number, c: number) => coef[c]![0]! + coef[c]![1]! * x + coef[c]![2]! * y;
}

type FillMode = { textured?: number; offset?: number; rim?: number; leakyInRehearsal?: boolean };
function fill(crop: RgbCrop, alpha: Uint8Array, band: Uint8Array, mode: FillMode, seed: number, rehearsal = false): RgbCrop {
  if (mode.leakyInRehearsal && rehearsal) return { ...crop, data: crop.data.slice() };
  const plane = ringPlane(crop, alpha, band);
  const next = rng(seed);
  const data = crop.data.slice();
  for (let i = 0; i < alpha.length; i++) {
    if (!alpha[i]) continue;
    const x = i % crop.width, y = Math.floor(i / crop.width);
    const noise = mode.textured ? mode.textured * gaussian(next) : 0;
    // A rim step on the hole's outer two pixels: a visible seam that the truth error barely weighs.
    const onRim = mode.rim && [[-2, 0], [2, 0], [0, -2], [0, 2]].some(([dx, dy]) => !alpha[(y + dy!) * crop.width + x + dx!]);
    const shift = (mode.offset ?? 0) + (onRim ? mode.rim! : 0);
    for (let c = 0; c < 3; c++) data[i * 4 + c] = Math.max(0, Math.min(255, Math.round(plane(x, y, c) + noise + shift)));
  }
  return { ...crop, data };
}

const atlas = (width: number, height: number): PartAtlas => ({
  workingSize: { width, height }, nativeSize: { width, height }, getMask: () => null, isReliable: () => false,
  listPicks: () => [], listParts: () => [],
});

type Call = { kind: string; rehearsal: boolean; alpha: Uint8Array; stageRaster?: Raster; crop: RgbCrop };

function competition(p: Panel, modes: Record<string, FillMode>, options: {
  layerSource?: Source; stage?: boolean; throwOnRehearsal?: 'transport' | 'unavailable' | 'abort';
  controller?: AbortController; kinds?: readonly string[]; localAlpha?: Uint8Array;
} = {}) {
  const layerSource = options.layerSource ?? { inpaint: 'donor' };
  const layer: Extract<Layer, { kind: 'patch' }> = { id: 'mark', kind: 'patch', where: { part: 'mark' }, source: layerSource, detail: 'none' };
  const kinds = options.kinds ?? ['inpaint:donor', 'inpaint:lama'];
  const proposals = proposeLayerCandidates(layer, { inpaintDonorAvailable: true, inpaintLamaAvailable: true, markRemovalAvailable: true })
    .filter(proposal => kinds.includes(proposal.sourceKind));
  const calls: Call[] = [];
  const runSource: RunSourceFn = (source, crop, alpha, band, stage) => {
    const kind = 'inpaint' in source ? `inpaint:${source.inpaint}` : 'op' in source ? `op:${source.op}` : 'fill';
    const rehearsal = stage !== undefined && stage.raster !== p.raster;
    calls.push({ kind, rehearsal, alpha: alpha.slice(), stageRaster: stage?.raster, crop });
    if (rehearsal && options.throwOnRehearsal === 'transport') throw new GeneralImageLayerSourceTransportError('dropped');
    if (rehearsal && options.throwOnRehearsal === 'abort') options.controller!.abort();
    return fill(crop, alpha, band, modes[kind] ?? {}, 11 + crop.roi.x * 7 + crop.roi.y, rehearsal);
  };
  const input: RunLayerCompetitionInput = {
    layer, intent: 'Remove the mark.', baseRaster: p.raster, matte: p.matte, proposals, runSource, sharePreviews: true,
    ...(options.stage === false ? {} : { stage: { atlas: atlas(p.raster.width, p.raster.height), grid: 'working' as const, frame: null } }),
    ...(options.controller ? { signal: options.controller.signal } : {}),
    ...(options.localAlpha ? {
      localRemovalScope: () => ({
        matte: { ...p.matte, alpha: options.localAlpha!, band: computeRing(options.localAlpha!, p.matte.roi.width, p.matte.roi.height, BAND) },
        limit: options.localAlpha,
      }),
    } : {}),
  };
  return { input, calls, proposals };
}

/** The ranker always answers the first label offered (the physical leader). */
const leaderRanker = () => vi.fn<CandidateRankerFn>(async request => {
  const labels = request.candidates.map(candidate => candidate.label);
  return { winner: labels[0]!, ranking: labels, reason: 'The first draft blends best.', defectBox: null };
});

/** Main's behaviour: the same competition with every rehearsal render refused, which is how main runs. */
async function mainControl(build: () => ReturnType<typeof competition>, extra: Partial<RunLayerCompetitionInput> = {}) {
  const control = build();
  const runSource: RunSourceFn = (source, crop, alpha, band, stage, signal) => {
    if (stage && stage.raster !== control.input.baseRaster) throw new GeneralImageLayerSourceTransportError('main has no rehearsal');
    return control.input.runSource(source, crop, alpha, band, stage, signal);
  };
  const rankCandidates = leaderRanker();
  const result = await runLayerCompetition({ ...control.input, runSource, rankCandidates, ...extra });
  return { result, rankCandidates };
}

function sameAsMain(branch: LayerCompetitionResult | null, main: LayerCompetitionResult | null) {
  expect(branch?.winner.proposal.id).toBe(main?.winner.proposal.id);
  expect(branch?.winner.raster.data).toEqual(main?.winner.raster.data);
  expect(branch?.reviewerCalls).toBe(main?.reviewerCalls);
  expect(branch?.rankDecision).toEqual(main?.rankDecision);
  expect(branch?.refused).toEqual(main?.refused);
  expect(branch?.finalistRehearsal).toBeUndefined();
}

// Recorded magnitudes. With a plain textured fill (sigma 6) against the smooth plane, the physical ranking led with the
// textured fill at every tried magnitude (sigma 2-9, low-pass offset 0-10), so it cannot be made the challenger by
// magnitude alone. The challenger scenario therefore gives the textured fill a 35-level step on its outer two pixels:
// physically it still leads (rim 10-50 all led), so main's ranker keeps it, while its truth error is about twice the
// smooth plane's. The plain textured fill is kept as the leader-outright case.
const MAIN_MODES = { 'inpaint:donor': {}, 'inpaint:lama': { textured: 6, rim: 35 } } as const;
const TEXTURED_MODES = { 'inpaint:donor': {}, 'inpaint:lama': { textured: 6 } } as const;
const mainScene = () => competition(panel(320, 240, ramp, 6, MARK), MAIN_MODES);

describe('decoy rehearsal of tied removal finalists', () => {
  it('reaches the ranker on main and keeps the seamed physical leader there (precondition)', async () => {
    const { result, rankCandidates } = await mainControl(mainScene);
    expect(removalCompare.decisions.length).toBeGreaterThan(0);
    expect(rankCandidates).toHaveBeenCalledOnce();
    expect(result!.reviewerCalls).toBe(1);
    expect(result!.winner.proposal.sourceKind).toBe('inpaint:lama');
    expect(result!.candidates.map(c => c.proposal.sourceKind)).toEqual(expect.arrayContaining(['inpaint:donor', 'inpaint:lama']));
  });

  it('chooses the truth-better challenger from the north and south windows without a ranker call', async () => {
    const { input, calls } = mainScene();
    const rankCandidates = leaderRanker();
    const started = performance.now();
    const result = await runLayerCompetition({ ...input, rankCandidates });
    const ms = performance.now() - started;
    expect(rankCandidates).not.toHaveBeenCalled();
    expect(result!.reviewerCalls).toBe(0);
    expect(result!.winner.proposal.sourceKind).toBe('inpaint:donor');
    expect(result!.finalistRehearsal).toMatchObject({ winner: 'challenger', windows: 2 });
    const [leaderError, challengerError] = result!.finalistRehearsal!.errors;
    expect(challengerError).toBeLessThan(leaderError);
    const event = events.at(-1)!;
    expect(event.windows!.map(w => w.direction)).toEqual(['n', 's']);
    expect(event.route).toBe('rank');
    expect(calls.filter(call => call.rehearsal)).toHaveLength(4);
    console.log(`rehearsal main route=rank windows=${event.windows!.map(w => `${w.direction}:${w.ringMeanRgb.map(v => v.toFixed(1)).join('/')}`).join(',')} `
      + `target=${event.targetRingMeanRgb!.map(v => v.toFixed(1)).join('/')} errors=${result!.finalistRehearsal!.errors.map(v => v.toFixed(2)).join('/')} `
      + `perWindow=${event.errors!.map(e => e.map(v => v.toFixed(2)).join('|')).join(' ')} calls=${event.sourceCalls} rehearsalMs=${event.ms} totalMs=${ms.toFixed(0)}`);
  });

  it('keeps a truth-better physical leader outright, without the ranker', async () => {
    const build = () => competition(panel(320, 240, ramp, 6, MARK), TEXTURED_MODES);
    const main = await mainControl(build);
    expect(main.rankCandidates).toHaveBeenCalledOnce();
    events.length = 0;
    const rankCandidates = leaderRanker();
    const result = await runLayerCompetition({ ...build().input, rankCandidates });
    expect(rankCandidates).not.toHaveBeenCalled();
    expect(result!.winner.raster.data).toEqual(main.result!.winner.raster.data);
    expect(result!.finalistRehearsal).toMatchObject({ winner: 'leader', windows: 2 });
    console.log(`rehearsal leader-outright errors=${result!.finalistRehearsal!.errors.map(v => v.toFixed(2)).join('/')}`);
  });

  it('rejects the east and west windows on a horizontal ramp by the ring check', async () => {
    const { input } = mainScene();
    await runLayerCompetition({ ...input, rankCandidates: leaderRanker() });
    const { selectRehearsalWindows } = await import('./finalistRehearsal');
    const { buildRemovalSurroundModel } = await import('./removalDraftSignals');
    const model = buildRemovalSurroundModel(input.baseRaster, input.matte);
    const all = selectRehearsalWindows({
      raster: input.baseRaster, roi: input.matte.roi, alpha: input.matte.alpha, band: input.matte.band,
      targets: [input.matte], ringMeanRgb: model.ringMeanRgb, bandGradMed: model.bandGradMed, bandPx: BAND,
    });
    expect(all.tries.slice(0, 2).map(t => t.verdict)).toEqual(['chosen', 'chosen']);
    // Two windows end the search, so read the east/west verdicts on a selection that cannot use north or south.
    const blocked = selectRehearsalWindows({
      raster: input.baseRaster, roi: input.matte.roi, alpha: input.matte.alpha, band: input.matte.band,
      targets: [input.matte], ringMeanRgb: model.ringMeanRgb, bandGradMed: model.bandGradMed, bandPx: BAND,
      groundedBoxes: [{ x: 0, y: 0, width: 320, height: 100 }, { x: 0, y: 140, width: 320, height: 100 }],
    });
    expect(Object.fromEntries(blocked.tries.map(t => [t.direction, t.verdict]))).toMatchObject({ n: 'overlap', s: 'overlap', w: 'ring', e: 'ring' });
    expect(blocked.windows).toHaveLength(0);
  });

  it('decides on the deferred route with no pending finalists', async () => {
    const { input } = mainScene();
    const result = await runLayerCompetition({ ...input, deferRanking: true });
    expect(result!.finalists).toBeUndefined();
    expect(result!.winner.proposal.sourceKind).toBe('inpaint:donor');
    expect(result!.finalistRehearsal?.winner).toBe('challenger');
    expect(events.at(-1)!.route).toBe('defer');
    console.log(`rehearsal main route=defer calls=${events.at(-1)!.sourceCalls} rehearsalMs=${events.at(-1)!.ms}`);
  });

  it.each([
    ['a uniform flat panel with near-equal fills', () => competition(panel(320, 240, () => [120, 120, 120], 0, MARK),
      { 'inpaint:donor': { offset: 2 }, 'inpaint:lama': { offset: -2 } }), 'undecided'],
    ['an op:remove-mark finalist', () => competition(panel(320, 240, ramp, 6, MARK),
      { 'op:remove-mark': {}, 'inpaint:lama': { textured: 6 } }, { kinds: ['op:remove-mark', 'inpaint:lama'] }), 'ineligible'],
    ['a mark covering most of the frame', () => competition(panel(120, 96, ramp, 6, { x: 10, y: 10, width: 100, height: 76 }), MAIN_MODES), 'no-windows'],
    ['a two-tone panel whose only free room is the other colour', () => competition(
      panel(200, 48, x => (x < 78 ? [90, 90, 90] : [170, 160, 150]), 6, { x: 30, y: 12, width: 40, height: 24 }), MAIN_MODES), 'no-windows'],
    ['a competition with no stage', () => competition(panel(320, 240, ramp, 6, MARK), MAIN_MODES, { stage: false }), 'ineligible'],
  ] as const)('equals main on %s', async (_name, build, outcome) => {
    const main = await mainControl(build);
    events.length = 0;
    const rankCandidates = leaderRanker();
    const branch = await runLayerCompetition({ ...build().input, rankCandidates });
    sameAsMain(branch, main.result);
    expect(rankCandidates.mock.calls.length).toBe(main.rankCandidates.mock.calls.length);
    expect(events.map(event => event.outcome)).toEqual([outcome]);
    // Deferred route: an undecided rehearsal returns main's pending finalists.
    const mainDefer = await mainControl(build, { deferRanking: true, rankCandidates: undefined });
    const branchDefer = await runLayerCompetition({ ...build().input, deferRanking: true });
    sameAsMain(branchDefer, mainDefer.result);
    expect(Boolean(branchDefer?.finalists)).toBe(Boolean(mainDefer.result?.finalists));
  });

  it('scores a leaky fill on the grey hole and gives a target-copying fill grey, not ink', async () => {
    const p = panel(320, 240, ramp, 6, MARK);
    const leaky = competition(p, { ...TEXTURED_MODES, 'inpaint:donor': { leakyInRehearsal: true } });
    const copies: number[] = [];
    const copier: RunSourceFn = (source, crop, alpha, band, stage, signal) => {
      if (!('inpaint' in source) || source.inpaint !== 'donor' || !stage || stage.raster === p.raster) {
        return leaky.input.runSource(source, crop, alpha, band, stage, signal);
      }
      // Copies the hole from the target's own position on whatever raster it is shown.
      const data = crop.data.slice();
      for (let i = 0; i < alpha.length; i++) {
        if (!alpha[i]) continue;
        const x = p.matte.roi.x + i % crop.width, y = p.matte.roi.y + Math.floor(i / crop.width);
        const o = (y * stage.raster.width + x) * 4;
        data.set(stage.raster.data.subarray(o, o + 3), i * 4);
        copies.push(stage.raster.data[o]!, stage.raster.data[o + 1]!, stage.raster.data[o + 2]!);
      }
      return { ...crop, data };
    };
    const leakResult = await runLayerCompetition({ ...leaky.input, rankCandidates: leaderRanker() });
    const leakEvent = events.at(-1)!;
    expect(leakEvent.outcome).not.toBe('ineligible');
    const donor = leakEvent.leaderKind === 'inpaint:donor' ? 0 : 1;
    // Grey 128 sits near this ramp's mid-panel level, so the leak costs mostly its missing texture; it still loses everywhere.
    leakEvent.errors![donor]!.forEach((error, w) => expect(error).toBeGreaterThan(leakEvent.errors![1 - donor]![w]! + 2));
    expect(leakResult!.winner.proposal.sourceKind).toBe('inpaint:lama');
    await runLayerCompetition({ ...leaky.input, runSource: copier, rankCandidates: leaderRanker() });
    expect(copies.length).toBeGreaterThan(0);
    expect(new Set(copies)).toEqual(new Set([128]));
  });

  it('renders with the finalist’s own local-removal matte', async () => {
    const p = panel(320, 240, ramp, 6, MARK);
    const localAlpha = p.matte.alpha.map((value, i) => (i % p.matte.roi.width) < 30 ? value : 0);
    const { input, calls } = competition(p, MAIN_MODES, { localAlpha });
    await runLayerCompetition({ ...input, rankCandidates: leaderRanker() });
    const rehearsalCalls = calls.filter(call => call.rehearsal);
    expect(rehearsalCalls.length).toBeGreaterThan(0);
    for (const call of rehearsalCalls) expect(call.alpha).toEqual(localAlpha);
  });

  it('keeps main’s result and records no refusal when a rehearsal render loses its connection', async () => {
    const build = () => competition(panel(320, 240, ramp, 6, MARK), MAIN_MODES, { throwOnRehearsal: 'transport' });
    const main = await mainControl(mainScene);
    events.length = 0;
    const rankCandidates = leaderRanker();
    const branch = await runLayerCompetition({ ...build().input, rankCandidates });
    sameAsMain(branch, main.result);
    expect(branch!.refused).toHaveLength(0);
    expect(events.map(event => event.outcome)).toEqual(['unavailable']);
  });

  it('returns null when Stop arrives during the rehearsal', async () => {
    const controller = new AbortController();
    const { input } = competition(panel(320, 240, ramp, 6, MARK), MAIN_MODES, { throwOnRehearsal: 'abort', controller });
    const rankCandidates = leaderRanker();
    await expect(runLayerCompetition({ ...input, rankCandidates })).resolves.toBeNull();
    expect(rankCandidates).not.toHaveBeenCalled();
  });

  it('never lets a challenger with more residual ink win through the rehearsal', async () => {
    outerInk.smoothResidual = 3;
    const main = await mainControl(mainScene);
    events.length = 0;
    const rankCandidates = leaderRanker();
    const branch = await runLayerCompetition({ ...mainScene().input, rankCandidates });
    const event = events.at(-1)!;
    expect(event.outcome).toBe('undecided');
    // The rehearsal measured the challenger as truth-better; the ink guard left the tie to the ranker as on main.
    expect(event.errors![1]!.every((error, w) => error < event.errors![0]![w]!)).toBe(true);
    sameAsMain(branch, main.result);
    expect(rankCandidates).toHaveBeenCalledOnce();
  });

  it('makes at most four rehearsal source calls per tie at any concurrency', async () => {
    for (const sandboxConcurrency of [1, 2, 8]) {
      const { input, calls } = mainScene();
      await runLayerCompetition({ ...input, rankCandidates: leaderRanker(), sandboxConcurrency });
      expect(calls.filter(call => call.rehearsal).length).toBeLessThanOrEqual(4);
    }
  });
});

