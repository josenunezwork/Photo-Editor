import { mkdtemp, readFile, realpath, rm, symlink, writeFile, cp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative } from 'node:path';
import { describe, expect, it, afterAll, beforeAll, afterEach, vi } from 'vitest';
import { assertDevelopmentPath, DAMAGE_SUBSET_IDS, evaluateDamageRepairReceipt, evaluateInsertionReceipts, findBlockedVerdictInJson, INSERTION_SUBSET_IDS, evaluateLiveGuardRatchet, PERSPECTIVE_SUBSET_IDS, type DamageRepairReceipt, type InsertionReceipt, runPaidCarrierCassetteReplayCheck } from './runtimeGateChecks';
import { createHash } from 'node:crypto';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImagePixels,
  type GeneralImageServiceRequest,
} from '@/lib/automation/generalImage/types';
import { composePaidCarrierResult } from '../generalImageWorker/composePaidCarrierResult';
import {
  createGeminiFrameMapping,
  cropGeminiFocusWindow,
  type GeminiFocusWindow,
} from '../generalImageWorker/geminiFrameMapping';
import { paidCarrierDiagnostics, withPaidResponseArchive } from '../generalImageWorker/paidResponseArchive';
import { findPaidCarrierCassettes, loadPaidCarrierCassette, replayPaidCarrierCassette } from './paidCarrierCassette';
import { main } from './replayPaidCarrierCassetteCore';

function validInsertionStandard(): InsertionReceipt {
  return {
    routeCalls: { assetSource: 4, workerGroundApplied: 2, studioShadow: 2, maskedTone: 4 },
    perspectiveCalls: {},
    table: [
      { split: 'fit', family: 'cutout-composite-blend', route: 'ground-composite', rendered: 1, cases: 1, changed: 1, inputMae: 14, previewMae: 13.8, nativeMae: 13.8, maxOutside: 0, previewNativeDigestMatches: 1 },
      { split: 'test', family: 'cutout-composite-blend', route: 'ground-composite', rendered: 1, cases: 1, changed: 1, inputMae: 8.5, previewMae: 7.0, nativeMae: 7.0, maxOutside: 0, previewNativeDigestMatches: 1 },
      { split: 'fit', family: 'layer-paste-harmonize', route: 'masked-tone', rendered: 1, cases: 1, changed: 1, inputMae: 55, previewMae: 19.3, nativeMae: 19.3, maxOutside: 0, previewNativeDigestMatches: 1 },
      { split: 'test', family: 'mark-replace', route: 'assetSource', rendered: 1, cases: 1, changed: 1, inputMae: 71, previewMae: 37.3, nativeMae: 37.3, maxOutside: 0, previewNativeDigestMatches: 1 },
    ],
    rows: INSERTION_SUBSET_IDS.map(id => ({
      id,
      family: 'mark-replace',
      route: 'assetSource',
      status: 'rendered',
      preview: { outsideAuthorizedMaxDelta: 0, protectedMaxDelta: 0, alphaMaxDelta: 0 },
      native: { outsideAuthorizedMaxDelta: 0, protectedMaxDelta: 0, alphaMaxDelta: 0 },
    })),
  };
}

function validInsertionPerspective(): InsertionReceipt {
  return {
    routeCalls: {},
    perspectiveCalls: { preview: 2, coldNative: 2, surfacePreview: 2, surfaceColdNative: 2, retainedNative: 2 },
    table: [
      { split: 'fit', family: 'perspective-insertion', route: 'perspective-insertion', rendered: 1, cases: 1, changed: 1, inputMae: 27.5, previewMae: 6.4, nativeMae: 2.3, coldNativeMae: 2.3, maxPlacementCornerPx: 0.05, maxOutside: 0 },
      { split: 'test', family: 'perspective-insertion', route: 'perspective-insertion', rendered: 1, cases: 1, changed: 1, inputMae: 42.3, previewMae: 3.5, nativeMae: 2.4, coldNativeMae: 2.4, maxPlacementCornerPx: 0.08, maxOutside: 0 },
    ],
    rows: PERSPECTIVE_SUBSET_IDS.map(id => ({
      id,
      family: 'perspective-insertion',
      route: 'perspective-insertion',
      status: 'rendered',
      preview: { outsideAuthorizedMaxDelta: 0, protectedMaxDelta: 0, alphaMaxDelta: 0 },
      native: { outsideAuthorizedMaxDelta: 0, protectedMaxDelta: 0, alphaMaxDelta: 0 },
    })),
  };
}

function validDamageReceipt(): DamageRepairReceipt {
  return {
    totals: {
      cases: DAMAGE_SUBSET_IDS.length,
      defective: DAMAGE_SUBSET_IDS.length - 1,
      shams: 1,
      meanTruthMaeBefore: 54.0,
      meanTruthMaeAfter: 45.0,
      driftedShams: 0,
      shamChangedPixels: 0,
      outsideAuthorizedMaxDelta: 0,
      protectedMaxDelta: 0,
      alphaMaxDelta: 0,
      keepPreviewMismatches: 0,
      reviewedCases: DAMAGE_SUBSET_IDS.length,
      fixtureFindingCases: DAMAGE_SUBSET_IDS.length - 1,
      improvedCaseCount: DAMAGE_SUBSET_IDS.length - 1,
      hostSourceExecutions: 5,
      rollbacks: 4,
      rollbackPrecision: 1,
    },
  };
}

describe('runtime gate path and verdict guards', () => {
  it('rejects forbidden holdout, heldout, and engine-baselines paths and symlinks', async () => {
    for (const forbidden of [
      '/private/tmp/holdout-fixtures/a.json',
      '/private/tmp/heldout/b.json',
      '/private/tmp/held-out/c.json',
      '/private/tmp/engine-baselines/d.json',
    ]) {
      await expect(assertDevelopmentPath(forbidden, true)).rejects.toThrow(/development paths only/i);
    }

    const base = await mkdtemp(join(await realpath(tmpdir()), 'rtgate-path-test-'));
    try {
      const target = join(base, 'real.json');
      const link = join(base, 'link.json');
      await writeFile(target, '{}');
      await symlink(target, link);
      await expect(assertDevelopmentPath(target)).resolves.toBe(target);
      await expect(assertDevelopmentPath(link)).rejects.toThrow(/non-symlink/i);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  it('flags blocked verdicts in receipts including the committed B13c receipt', async () => {
    expect(findBlockedVerdictInJson('ok.json', JSON.stringify({ verdict: 'ready' }))).toBeNull();
    expect(findBlockedVerdictInJson('bad.json', JSON.stringify({ verdict: 'blocked' }))).toEqual({ path: 'bad.json', verdict: 'blocked' });
    expect(findBlockedVerdictInJson('bad2.json', JSON.stringify({ verdict: 'BLOCKED' }))).toEqual({ path: 'bad2.json', verdict: 'BLOCKED' });

    const repo = resolve(import.meta.dirname, '../..');
    const b13Raw = await readFile(join(repo, 'scripts/engine-eval/b13-seam-refinements-receipt.json'), 'utf8');
    expect(findBlockedVerdictInJson('scripts/engine-eval/b13-seam-refinements-receipt.json', b13Raw)).toEqual({
      path: 'scripts/engine-eval/b13-seam-refinements-receipt.json',
      verdict: 'blocked',
    });
  });
});

describe('runtime gate truth-bank pass-line evaluators', () => {
  it('accepts valid insertion receipts and fails on scope leaks, dropped ground-composite, or Keep drift', () => {
    expect(evaluateInsertionReceipts(validInsertionStandard(), validInsertionPerspective())).toBeNull();

    const droppedGround = validInsertionStandard();
    expect(evaluateInsertionReceipts(
      { ...droppedGround, routeCalls: { ...droppedGround.routeCalls, workerGroundApplied: 1 } },
      validInsertionPerspective(),
    )).toMatch(/ground-composite applied 1\/2/);

    const alphaLeak = validInsertionStandard();
    const leakedRows = alphaLeak.rows.map((row, idx) => idx === 0
      ? { ...row, native: { outsideAuthorizedMaxDelta: 0, protectedMaxDelta: 0, alphaMaxDelta: 12 } }
      : row);
    expect(evaluateInsertionReceipts({ ...alphaLeak, rows: leakedRows }, validInsertionPerspective())).toMatch(/mutated alpha/);

    const keepDrift = validInsertionPerspective();
    const driftedTable = keepDrift.table.map((row, idx) => idx === 0 ? { ...row, nativeMae: 6.5, coldNativeMae: 2.3 } : row);
    expect(evaluateInsertionReceipts(validInsertionStandard(), { ...keepDrift, table: driftedTable })).toMatch(/drifted from cold native Keep/);
  });

  it('accepts valid damage-repair receipts and fails on sham drift, zero executions, or truth regression', () => {
    expect(evaluateDamageRepairReceipt(validDamageReceipt())).toBeNull();

    const base = validDamageReceipt();
    expect(evaluateDamageRepairReceipt({ totals: { ...base.totals, driftedShams: 1, shamChangedPixels: 4 } })).toMatch(/Clean sham drifted/);
    expect(evaluateDamageRepairReceipt({ totals: { ...base.totals, hostSourceExecutions: 0 } })).toMatch(/under-executed/);
    expect(evaluateDamageRepairReceipt({ totals: { ...base.totals, improvedCaseCount: DAMAGE_SUBSET_IDS.length - 2 } })).toMatch(/under-executed/);
    expect(evaluateDamageRepairReceipt({ totals: { ...base.totals, fixtureFindingCases: 0 } })).toMatch(/under-executed/);
    expect(evaluateDamageRepairReceipt({ totals: { ...base.totals, fixtureFindingCases: DAMAGE_SUBSET_IDS.length - 2 } })).toBeNull();
    expect(evaluateDamageRepairReceipt({ totals: { ...base.totals, meanTruthMaeAfter: 56 } })).toMatch(/regressed mean truth MAE/);
    expect(evaluateDamageRepairReceipt({ totals: { ...base.totals, outsideAuthorizedMaxDelta: 2 } })).toMatch(/Scope violation/);
  });
});

describe('live guard ratchet counts', () => {
  const baseline = { neighbourFailing: 0, failures: { neighbours: [] as string[] } };
  const floors = { removalCompetition: 2, workerRetry: 1 };
  const row = (id: string, grid: string, route: string, protectedPixels = 0) => ({ id, grid, route, counts: { protected: protectedPixels, excluded: 0, exterior: 0, alpha: 0, edited: 1 } });
  const healthy = [
    row('competition/a', 'preview', 'ok'), row('competition/a', 'keep-2x', 'ok'),
    row('worker-retry/b', 'preview', 'host:retry-source:donor'),
  ];

  it('reports the measured cell counts instead of counts copied from the baseline', () => {
    const result = evaluateLiveGuardRatchet(healthy, baseline, floors);
    expect(result.counts).toEqual({ neighbourCells: 3, neighbourFailing: 0, removalCompetition: 2, workerRetry: 1 });
    expect(result.issues).toEqual([]);
  });

  it('fails on a real failing cell, a new failing cell id, and a guard that stopped executing', () => {
    expect(evaluateLiveGuardRatchet([...healthy, row('competition/c', 'preview', 'ok', 4)], baseline, floors).issues.join(' ')).toMatch(/neighbourFailing rose from 0 to 1.*neighbours added 1 failing/s);
    expect(evaluateLiveGuardRatchet(healthy.slice(0, 2), baseline, floors).issues.join(' ')).toMatch(/workerRetry did not execute/);
    expect(evaluateLiveGuardRatchet(healthy.slice(0, 1), baseline, floors).issues.join(' ')).toMatch(/removalCompetition executions fell from 2 to 1/);
  });
});

describe('runtimeGate.cassetteBank', () => {
/**
 * Wraps a composition so byte-identical inputs run it once: the key is SHA-256 over every typed-array byte and scalar field
 * of the input (checkTrace excluded), hashed before the call because composition zeroes the frame. A hit restores what the
 * replay reads from the real call: the checkTrace writes, the returned result or the thrown error, and each fetch attempt.
 */
function memoiseComposition<I extends { checkTrace?: Record<string, number | string> }, R>(compose: (input: I) => R): { compose: (input: I) => R; calls: () => number } {
  type Outcome = { trace: Record<string, number | string>; fetches: number } & ({ ok: true; value: R } | { ok: false; error: unknown });
  const memo = new Map<string, Outcome>();
  let calls = 0;
  const feed = (hash: ReturnType<typeof createHash>, value: unknown): void => {
    if (ArrayBuffer.isView(value)) { hash.update(`<${value.constructor.name}:${value.byteLength}>`); hash.update(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)); return; }
    if (Array.isArray(value)) { hash.update(`[${value.length}`); for (const item of value) feed(hash, item); hash.update(']'); return; }
    if (value !== null && typeof value === 'object') {
      hash.update('{');
      for (const key of Object.keys(value).sort()) { hash.update(JSON.stringify(key)); feed(hash, (value as Record<string, unknown>)[key]); }
      hash.update('}');
      return;
    }
    hash.update(value === undefined ? 'u' : `${typeof value}:${JSON.stringify(value)}`);
  };
  return {
    calls: () => calls,
    compose: input => {
      const hash = createHash('sha256');
      feed(hash, { ...input, checkTrace: undefined });
      const key = hash.digest('hex');
      let outcome = memo.get(key);
      if (!outcome) {
        calls++;
        const replayFetch = globalThis.fetch;
        let fetches = 0;
        globalThis.fetch = ((...args: Parameters<typeof fetch>) => { fetches++; return replayFetch(...args); }) as typeof fetch;
        try {
          const value = compose(input);
          outcome = { ok: true, value, trace: { ...input.checkTrace }, fetches };
        } catch (error) {
          outcome = { ok: false, error, trace: { ...input.checkTrace }, fetches };
        } finally {
          globalThis.fetch = replayFetch;
        }
        memo.set(key, outcome);
        if (outcome.ok) return outcome.value;
        throw outcome.error;
      }
      if (input.checkTrace) Object.assign(input.checkTrace, outcome.trace);
      for (let i = 0; i < outcome.fetches; i++) void globalThis.fetch('offline://replay').catch(() => undefined);
      if (outcome.ok) return outcome.value;
      throw outcome.error;
    },
  };
}

describe('paid carrier cassette replay check', () => {
  // The synthetic bank is generated once; every replay case copies it instead of regenerating it, and the five replays
  // (pass, two mutated compositions, two mutated generators) run together because each owns a temp dir.
  let sharedDir = '';
  let entries = [] as Awaited<ReturnType<typeof import('./generatePaidCarrierCassetteBank').generateBank>>;
  let results = null as null | {
    pass: Awaited<ReturnType<typeof runPaidCarrierCassetteReplayCheck>>;
    stricter: Awaited<ReturnType<typeof runPaidCarrierCassetteReplayCheck>>;
    looser: Awaited<ReturnType<typeof runPaidCarrierCassetteReplayCheck>>;
    extra: Awaited<ReturnType<typeof runPaidCarrierCassetteReplayCheck>>;
    missing: Awaited<ReturnType<typeof runPaidCarrierCassetteReplayCheck>>;
  };
  let realComposeCalls = 0;
  beforeAll(async () => {
    const { composePaidCarrierResult } = await import('../generalImageWorker/composePaidCarrierResult');
    const { generateBank } = await import('./generatePaidCarrierCassetteBank');
    sharedDir = await mkdtemp(join(tmpdir(), 'paid-carrier-shared-'));
    entries = await generateBank(sharedDir);
    const shared = async (dir: string) => { await cp(sharedDir, dir, { recursive: true }); return entries; };
    // pass, extra and missing replay the same cassettes with the real composition: it runs once per cassette for all three.
    const real = memoiseComposition(composePaidCarrierResult);
    const [pass, stricter, looser, extra, missing] = await Promise.all([
      runPaidCarrierCassetteReplayCheck({ generate: shared, compose: real.compose }),
      runPaidCarrierCassetteReplayCheck({ generate: shared, compose: input => {
        input.checkTrace!.rejectedCheck = 'drift';
        throw new Error('stricter drift');
      } }),
      runPaidCarrierCassetteReplayCheck({ generate: shared, compose: input => composePaidCarrierResult({ ...input, checkTrace: undefined }) }),
      runPaidCarrierCassetteReplayCheck({ generate: async dir => [...await shared(dir), { name: 'unpinned-extra', verdict: 'accepted' } as (typeof entries)[number]], compose: real.compose }),
      runPaidCarrierCassetteReplayCheck({ generate: async dir => (await shared(dir)).slice(1), compose: real.compose }),
    ]);
    results = { pass, stricter, looser, extra, missing };
    realComposeCalls = real.calls();
  }, 300_000);
  afterAll(async () => { if (sharedDir) await rm(sharedDir, { recursive: true, force: true }); });

  it('passes on the committed synthetic bank with every verdict pinned, offline', () => {
    const check = results!.pass;
    expect(check.reason).toBeNull();
    expect(check.executed).toMatchObject({ acceptedCassettes: 8, refusedCassettes: 4 });
    expect(check.metrics).toMatchObject({ cassetteVerdictChanges: 0, replayPixelsChanged: 0, networkCalls: 0 });
    // The real composition ran once per distinct cassette input across pass, extra and missing.
    expect(realComposeCalls).toBe(12);
  });

  it('fails, naming the cassette and the re-record command, when a composition change flips a recorded verdict', () => {
    const { stricter, looser } = results!;
    expect(stricter.passed).toBe(false);
    expect(stricter.reason).toMatch(/verdict changed on 12 cassette\(s\).*accepted-removal: recorded accepted\(-\) now replays refused\(drift\).*PAID_CARRIER_BANK_RECORD=1/s);
    expect(looser.reason).toMatch(/alignment-outside-mask-refusal: recorded refused\(alignment-outside-mask\) now replays refused\(-\)/);
  });

  it('fails, naming the cassette, when the generator produces one the manifest does not pin, and still fails on one no longer generated', () => {
    const { extra, missing } = results!;
    expect(extra.passed).toBe(false);
    expect(extra.reason).toMatch(/unpinned-extra: generated but not pinned in the manifest/);
    expect(missing.reason).toMatch(/in the manifest but no longer generated/);
  });

  it('commits verdicts only: the manifest is synthetic and no image sits beside it', async () => {
    const { readdir } = await import('node:fs/promises');
    const { PAID_CARRIER_BANK_DIR } = await import('./generatePaidCarrierCassetteBank');
    expect(await readdir(PAID_CARRIER_BANK_DIR)).toEqual(['manifest.json']);
    expect(JSON.parse(await readFile(join(PAID_CARRIER_BANK_DIR, 'manifest.json'), 'utf8')).synthetic).toBe(true);
  });
});
});

describe('paidCarrierCassette', () => {
// Synthetic only: a textured surface with a dark mark (the removal target) and, outside the mask, a light "bowl".
// A fake paid service composes exactly like the Gemini adapter (same plane names and check record), wrapped in the real
// archive writer, so the cassette on disk is the one a live run files. The replay must reproduce the recorded verdict,
// checks and pixels offline, and report a change when the composition changes.
const W = 192, H = 160;
const FOCUS = { x: 16, y: 16, width: 160, height: 128 };
const inMark = (x: number, y: number) => x >= 84 && x < 108 && y >= 68 && y < 92;
const inMask = (x: number, y: number) => x >= 80 && x < 112 && y >= 64 && y < 96;
const inBowl = (x: number, y: number) => (x - 140) ** 2 + (y - 80) ** 2 < 14 ** 2;
const hash = (x: number, y: number, seed: number) => { const n = Math.sin(x * 12.9898 + y * 78.233 + seed * 37.719) * 43758.5453; return n - Math.floor(n); };
const surface = (x: number, y: number) => 120 + Math.round(10 * Math.sin(x / 5) + 8 * Math.cos(y / 4) + 6 * (hash(x, y, 1) - 0.5));
function raster(pixel: (x: number, y: number) => number, width = W, height = H): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const v = Math.max(0, Math.min(255, pixel(x, y)));
    data.set([v, Math.max(0, v - 12), Math.max(0, v - 30), 255], (y * width + x) * 4);
  }
  return data;
}
const source = raster((x, y) => inMark(x, y) ? 30 : inBowl(x, y) ? 230 : surface(x, y));
const mask = new Uint8Array(W * H * 4);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (inMask(x, y)) mask.fill(255, (y * W + x) * 4, (y * W + x) * 4 + 4);
const softZone = new Uint8Array(W * H * 4);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const p = (y * W + x) * 4; softZone[p] = inMark(x, y) ? 255 : 0; softZone[p + 3] = 255; }
const pixels = (data: Uint8Array): GeneralImagePixels => encodeGeneralImagePixels(W, H, data)!;
const focus: GeminiFocusWindow = { sourceWidth: W, sourceHeight: H, ...FOCUS, mapping: createGeminiFrameMapping(FOCUS.width, FOCUS.height, FOCUS.width * 2, FOCUS.height * 2)! };
// Carriers on the focus-window grid: a clean return, and one that also erases the bowl outside the mask.
const cleanCarrier = cropGeminiFocusWindow(raster((x, y) => inBowl(x, y) ? 230 : surface(x, y) + Math.round(2 * (hash(x, y, 7) - 0.5))), focus);

const request = (withSoftZone: boolean): GeneralImageServiceRequest => ({
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'cassette-task', intentEpoch: 0, prompt: 'Remove the dark mark.',
  source: { id: 'source', role: 'source', name: 'Photo', ...pixels(source) },
  mask: { id: 'mask', role: 'mask', name: 'Mask', ...pixels(mask) },
  maxCostMicros: 500_000, cropOnly: true, patchKind: 'remove', ...(withSoftZone ? { softZone: pixels(softZone) } : {}),
});

/** The Gemini adapter's composition step, verbatim in shape: planes, then compose with a check trace, then the record. */
function fakeGemini(carrier: Uint8Array) {
  return {
    status: async () => ({ available: true }),
    imageEdit: async (req: GeneralImageServiceRequest) => {
      const diagnostics = paidCarrierDiagnostics()!;
      const nativeSource = decodeGeneralImagePixels(req.source)!, nativeMask = decodeGeneralImagePixels(req.mask!)!;
      const target = { source: cropGeminiFocusWindow(nativeSource, focus), mask: cropGeminiFocusWindow(nativeMask, focus), width: focus.width, height: focus.height };
      let zone = null as { core: Uint8Array; protectedPixels: Uint8Array } | null;
      if (req.softZone) {
        const window = cropGeminiFocusWindow(decodeGeneralImagePixels(req.softZone)!, focus);
        zone = { core: new Uint8Array(window.length / 4), protectedPixels: new Uint8Array(window.length / 4) };
        for (let i = 0; i < window.length / 4; i++) { if (window[i * 4]) zone.core[i] = 255; if (window[i * 4 + 1]) zone.protectedPixels[i] = 255; }
      }
      const frame = new Uint8Array(carrier);
      const checkTrace: Record<string, number | string> = {};
      diagnostics.plane('target-source', target.width, target.height, target.source);
      diagnostics.plane('target-mask', target.width, target.height, target.mask);
      diagnostics.plane('frame', target.width, target.height, frame);
      const record = (outcome: string) => diagnostics.checks({ outcome, patchKind: 'remove', regionalPatch: true, focus: FOCUS, carrierRegistration: null, checks: checkTrace });
      try {
        const composed = composePaidCarrierResult({
          frame, source: nativeSource, mask: nativeMask, width: W, height: H, target, focus, fullFrame: true, gateMode: 'off', targetRects: null,
          prompt: req.prompt, patchKind: 'remove', regionalPatch: true, registrationReference: null, carrierRegistration: null,
          ...(zone ? { softZone: zone } : {}), checkTrace,
        });
        record('accepted');
        return { pixels: encodeGeneralImagePixels(W, H, composed.pixels)!, summary: '', measurements: composed.measurements, chargedMicros: 0, costStatus: 'actual' as const };
      } catch (error) {
        record(error instanceof Error ? error.message : 'failed');
        throw error;
      } finally {
        await diagnostics.flush();
      }
    },
  };
}

const roots: string[] = [];
afterEach(async () => { vi.restoreAllMocks(); for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
async function record(carrier: Uint8Array, withSoftZone = true): Promise<{ root: string; call: string; accepted: boolean }> {
  const root = await mkdtemp(join(tmpdir(), 'paid-cassette-')); roots.push(root);
  const service = withPaidResponseArchive(fakeGemini(carrier) as never, root, 'gemini');
  const accepted = await service.imageEdit(request(withSoftZone), new AbortController().signal).then(() => true, () => false);
  const [call] = await readdir(root);
  return { root, call: join(root, call!), accepted };
}

it('replays a recorded accepted paid carrier offline with the same verdict, checks and pixels', async () => {
  const fetchSpy = vi.spyOn(globalThis, 'fetch');
  const { root, call, accepted } = await record(cleanCarrier);
  expect(accepted).toBe(true);
  expect(relative(process.cwd(), root).startsWith('..')).toBe(true); // cassettes never live in the repository
  expect((await readdir(call)).sort()).toEqual(['checks-0.json', 'plane-frame.png', 'plane-target-mask.png', 'plane-target-source.png', 'receipt.json',
    'replay-mask.png', 'replay-request.json', 'replay-result-0.png', 'replay-result.json', 'replay-soft-zone.png', 'replay-source.png']);
  expect(await findPaidCarrierCassettes(root)).toEqual([call]);
  const report = replayPaidCarrierCassette(await loadPaidCarrierCassette(call));
  expect(report).toMatchObject({
    fidelity: 'full', targetMatchesRequest: true, recorded: { verdict: 'accepted' }, replay: { verdict: 'accepted', outsideMaskChangedPixels: 0 },
    verdictChanged: false, rejectedCheckChanged: false, checkDeltas: [], pixels: { changedPixels: 0, maxChannelDelta: 0 }, networkCalls: 0,
  });
  expect(report.replay.measurements?.softZoneRingSamples).toBeGreaterThan(0); // the soft zone travelled through the cassette
  expect(report.witness?.changed).toBe(false);
  expect(fetchSpy).not.toHaveBeenCalled();
});

it('counts and refuses any network attempt during a replay', async () => {
  const fetchSpy = vi.spyOn(globalThis, 'fetch');
  const { call } = await record(cleanCarrier);
  const report = replayPaidCarrierCassette(await loadPaidCarrierCassette(call), { compose: input => {
    fetch('https://example.invalid/').catch(() => undefined);
    return composePaidCarrierResult(input);
  } });
  expect(report.networkCalls).toBe(1);
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(globalThis.fetch).toBe(fetchSpy);
});

it('the CLI replays an archive root and refuses held-out paths', async () => {
  const { root } = await record(cleanCarrier);
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  expect(await main(['--fail-on-change', root])).toBe(0);
  expect(log.mock.calls.map(args => String(args[0])).join('\n')).toMatch(/full recorded=accepted replay=accepted verdict-same checkDeltas=0 pixelsChanged=0/);
  await expect(main([join(root, 'heldout')])).rejects.toThrow('held-out');
});
});
