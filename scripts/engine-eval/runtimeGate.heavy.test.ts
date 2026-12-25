import { mkdtemp, rm, writeFile, mkdir, readdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative } from 'node:path';
import { describe, expect, it, afterEach, vi } from 'vitest';
import { runRuntimeGate } from './runtimeGateChecks';
import { spawnSync } from 'node:child_process';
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
import { loadPaidCarrierCassette, replayPaidCarrierCassette } from './paidCarrierCassette';

describe('runtime gate live offline checks', () => {
  it('passes turn-1 local-first & crop-hold and enforces zero paid or network calls', async () => {
    const repo = resolve(import.meta.dirname, '../..');
    const summary = await runRuntimeGate({
      repo,
      only: ['turn1-local-first-and-crop-hold'],
      budgetSeconds: 60,
    });
    expect(summary.paidCalls).toBe(0);
    expect(summary.networkCalls).toBe(0);
    expect(summary.verdict).toBe('ready');
    expect(summary.passed).toBe(true);
    expect(summary.checks).toHaveLength(1);
    expect(summary.checks[0]!.executed.paidDispatches).toBe(0);
    expect(summary.checks[0]!.executed.roguePaidDispatches).toBe(0);
    expect(summary.checks[0]!.executed.regionalHoldAdmitted).toBe(1);
    expect(summary.checks[0]!.executed.adversarialRefusals).toBe(5);
  }, 180_000);

  it('passes real worker layer-source and paid-carrier entrypoints with pixel lock and grain restoration', async () => {
    const repo = resolve(import.meta.dirname, '../..');
    const summary = await runRuntimeGate({
      repo,
      only: ['worker-and-paid-carrier-entrypoints'],
      budgetSeconds: 60,
    });
    expect(summary.verdict).toBe('ready');
    expect(summary.passed).toBe(true);
    const check = summary.checks[0]!;
    expect(check.executed.workerProgramsRun).toBeGreaterThanOrEqual(2);
    expect(check.executed.groundApplied).toBe(1);
    expect(check.executed.adversarialRejected).toBe(3);
    expect(check.metrics.outsideFeatherMaxDelta).toBe(0);
    expect(check.metrics.matteAlphaLeaked).toBe(0);
    expect(Number(check.metrics.maxKeepScaleDrift)).toBeLessThanOrEqual(1.5);
    expect(Number(check.metrics.grainAppliedSigma)).toBeGreaterThan(0);
  }, 180_000);

  it('blocks when a receipt verdict in the checked commit is blocked and fails when runtime budget is exceeded', async () => {
    const repo = resolve(import.meta.dirname, '../..');
    // The refusal and the budget refusal share the cheapest check (guard-ratchet reads receipts, no pixel work), run together.
    const ratchet = { repo, only: ['guard-ratchet'] as ['guard-ratchet'],
      // The cx/cf-b13c merge as it exists on main. The older id 1d1add7e2 was rewritten out of main's history and
      // survives only in old local clones, so a fresh checkout (CI) could not resolve it and the check read no receipts.
      checkCommit: '00ae3838c64f' };
    const [blocked, overBudget] = await Promise.all([
      runRuntimeGate({ ...ratchet, budgetSeconds: 60 }),
      runRuntimeGate({ ...ratchet, budgetSeconds: 0.0001 }),
    ]);
    expect(blocked.verdict).toBe('blocked');
    expect(blocked.passed).toBe(false);
    expect(blocked.failures[0]).toMatch(/b13-seam-refinements-receipt\.json.*verdict="blocked"/i);

    expect(overBudget.verdict).toBe('blocked');
    expect(overBudget.passed).toBe(false);
    expect(overBudget.failures.some(f => f.startsWith('runtime-budget:'))).toBe(true);
  }, 180_000);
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
const bowlErasingCarrier = cropGeminiFocusWindow(raster((x, y) => surface(x, y)), focus);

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

it('replays a recorded refusal (a carrier that erased an object beside the zone) with the same refused check', async () => {
  const { call, accepted } = await record(bowlErasingCarrier);
  expect(accepted).toBe(false);
  const report = replayPaidCarrierCassette(await loadPaidCarrierCassette(call));
  expect(report.recorded.verdict).toBe('refused');
  expect(report.recorded.message).toBeTruthy();
  expect(report.recorded.rejectedCheck).toBe('alignment-outside-mask');
  expect(report).toMatchObject({ replay: { verdict: 'refused', message: report.recorded.message, rejectedCheck: report.recorded.rejectedCheck }, verdictChanged: false, checkDeltas: [], pixels: null, networkCalls: 0 });
});

it('reports what a composition change does to a recorded call: verdict, check values and pixels', async () => {
  const { call } = await record(cleanCarrier);
  const cassette = await loadPaidCarrierCassette(call);
  const stricter = replayPaidCarrierCassette(cassette, { compose: input => {
    input.checkTrace!.exteriorResidual = 99; input.checkTrace!.rejectedCheck = 'exterior-residual';
    throw new Error('stricter exterior check');
  } });
  expect(stricter).toMatchObject({ verdictChanged: true, rejectedCheckChanged: true, replay: { verdict: 'refused', rejectedCheck: 'exterior-residual' }, pixels: null });
  expect(stricter.checkDeltas).toEqual(expect.arrayContaining([{ check: 'rejectedCheck', recorded: null, replay: 'exterior-residual' }]));
  const brighter = replayPaidCarrierCassette(cassette, { compose: input => {
    const composed = composePaidCarrierResult(input);
    composed.pixels[(80 * W + 96) * 4] = composed.pixels[(80 * W + 96) * 4]! ^ 0x20;
    return composed;
  } });
  expect(brighter).toMatchObject({ verdictChanged: false, pixels: { changedPixels: 1, maxChannelDelta: 32 } });
});

it('replays an older archive without the request side as regional-only', async () => {
  const { call } = await record(cleanCarrier, false);
  await unlink(join(call, 'replay-request.json'));
  const report = replayPaidCarrierCassette(await loadPaidCarrierCassette(call));
  expect(report).toMatchObject({ fidelity: 'regional-only', targetMatchesRequest: null, replay: { verdict: 'accepted' }, verdictChanged: false, pixels: null });
});

/** Runs a script under plain `vite-node <file>`, the way `npx vite-node` does. */
function viteNode(script: string, args: readonly string[] = []) {
  return spawnSync(process.execPath, [join(process.cwd(), 'node_modules/vite-node/vite-node.mjs'), script, ...args], {
    cwd: process.cwd(), encoding: 'utf8', timeout: 120_000, env: { PATH: process.env.PATH, HOME: process.env.HOME },
  });
}

const CLI_ENTRY = 'scripts/engine-eval/replayPaidCarrierCassette.ts';

it('the documented replay command prints its usage with no arguments and fails on a missing call directory', () => {
  const usage = viteNode(CLI_ENTRY);
  expect(usage.stderr).toContain('Usage: replayPaidCarrierCassette.ts');
  expect(usage.status).toBe(2);
  expect(viteNode(CLI_ENTRY, ['--fail-on-change', '/nonexistent/calls']).status).not.toBe(0);
}, 240_000);

it('importing the replay module never runs main(), whatever the command line names', async () => {
  // vite-node only loads files under the project root; .tmp/ is the ignored scratch folder.
  await mkdir(join(process.cwd(), '.tmp'), { recursive: true });
  const dir = await mkdtemp(join(process.cwd(), '.tmp', 'cassette-importer-'));
  try {
    const module = join(process.cwd(), 'scripts/engine-eval/replayPaidCarrierCassetteCore.ts');
    const importer = join(dir, 'importer.ts');
    await writeFile(importer, `import { main } from '${module}';\nconsole.log(\`imported \${typeof main}\`);\n`);
    for (const args of [[], [module], ['--fail-on-change', '/nonexistent/calls']]) {
      const imported = viteNode(relative(process.cwd(), importer), args);
      expect(imported.stdout.trim()).toBe('imported function');
      expect(imported.stderr).not.toContain('Usage:');
      expect(imported.status).toBe(0);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 240_000);
});
