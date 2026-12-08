import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, expect, it, vi } from 'vitest';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImagePixels, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { composePaidCarrierResult } from '../generalImageWorker/composePaidCarrierResult';
import { createGeminiFrameMapping, cropGeminiFocusWindow, type GeminiFocusWindow } from '../generalImageWorker/geminiFrameMapping';
import { paidCarrierDiagnostics, withPaidResponseArchive } from '../generalImageWorker/paidResponseArchive';
import { findPaidCarrierCassettes, loadPaidCarrierCassette, replayPaidCarrierCassette } from './paidCarrierCassette';
import { isReplayCliEntry, main } from './replayPaidCarrierCassette';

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

it('replays an older archive without the request side as regional-only', async () => {
  const { call } = await record(cleanCarrier, false);
  await unlink(join(call, 'replay-request.json'));
  const report = replayPaidCarrierCassette(await loadPaidCarrierCassette(call));
  expect(report).toMatchObject({ fidelity: 'regional-only', targetMatchesRequest: null, replay: { verdict: 'accepted' }, verdictChanged: false, pixels: null });
});

it('the CLI replays an archive root and refuses held-out paths', async () => {
  const { root } = await record(cleanCarrier);
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  expect(await main(['--fail-on-change', root])).toBe(0);
  expect(log.mock.calls.map(args => String(args[0])).join('\n')).toMatch(/full recorded=accepted replay=accepted verdict-same checkDeltas=0 pixelsChanged=0/);
  await expect(main([join(root, 'heldout')])).rejects.toThrow('held-out');
});

/** Runs a script under plain `vite-node <file>`, the way `npx vite-node` does (argv[1] becomes the vite-node bin). */
function viteNode(script: string, args: readonly string[] = [], path = process.env.PATH) {
  return spawnSync(process.execPath, [join(process.cwd(), 'node_modules/vite-node/vite-node.mjs'), script, ...args], {
    cwd: process.cwd(), encoding: 'utf8', timeout: 120_000, env: { PATH: path, HOME: process.env.HOME },
  });
}

const CLI = 'scripts/engine-eval/replayPaidCarrierCassette.ts';

/** A scratch folder whose path holds spaces, with a vite config, a symlink to the CLI and an importer of it. */
async function spacedScratch() {
  await mkdir(join(process.cwd(), '.tmp'), { recursive: true });
  const dir = await mkdtemp(join(process.cwd(), '.tmp', 'cli entry '));
  const config = join(dir, 'vite config.ts');
  await symlink(join(process.cwd(), 'vite.config.ts'), config);
  const link = join(dir, 'cli link.ts');
  await symlink(join(process.cwd(), CLI), link);
  const importer = join(dir, 'importer.ts');
  await writeFile(importer, `import { main } from '${join(process.cwd(), CLI)}';\nconsole.log(\`imported \${typeof main}\`);\n`);
  return { dir, config, link, importer };
}

it('the replay CLI is the entry when the first file resolves to it, however it is spelled', async () => {
  const { dir, config, link, importer } = await spacedScratch();
  try {
    const url = pathToFileURL(join(process.cwd(), CLI)).href;
    const launcher = join(process.cwd(), 'node_modules/vite-node/vite-node.mjs');
    const entry = (args: string) => isReplayCliEntry(url, ['node', launcher], () => `node ${launcher} ${args}`);
    for (const args of [
      CLI, `./${CLI}`, join(process.cwd(), CLI), 'scripts//engine-eval/replayPaidCarrierCassette.ts',
      'scripts/engine-eval/../engine-eval/replayPaidCarrierCassette.ts', link, `${CLI} --fail-on-change /calls`,
      `--options.deps.fallbackCJS true ${CLI}`, `--config ${config} ${CLI}`, `-c ${config} --mode dev ${CLI}`,
      `--root ${dir} ${CLI}`, `-w ${CLI}`, 'no/such/file.ts',
    ]) expect(entry(args), args).toBe(true);
    for (const args of [importer, `${importer} ${CLI}`, `${importer} ${link}`, `--config ${config} ${importer} ${CLI}`]) {
      expect(entry(args), args).toBe(false);
    }
    expect(isReplayCliEntry(url, ['node', launcher], () => '')).toBe(true);
    expect(isReplayCliEntry(url, ['node', join(process.cwd(), CLI)], () => '')).toBe(true);
    expect(isReplayCliEntry(url, ['node', '/work/vitest.mjs'], () => `node ${launcher} ${CLI}`)).toBe(false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('a direct vite-node run of the replay CLI never passes by doing nothing, however it is spelled', async () => {
  const { dir, config, link } = await spacedScratch();
  try {
    for (const args of [
      ['scripts//engine-eval/replayPaidCarrierCassette.ts'], ['scripts/engine-eval/../engine-eval/replayPaidCarrierCassette.ts'],
      ['--options.deps.fallbackCJS', 'true', CLI], ['--config', config, CLI], [relative(process.cwd(), link)],
    ]) {
      const usage = viteNode(args[0]!, args.slice(1));
      expect(usage.stderr, args.join(' ')).toContain('Usage: replayPaidCarrierCassette.ts');
      expect(usage.status, args.join(' ')).toBe(2);
      expect(viteNode(args[0]!, [...args.slice(1), '--fail-on-change', '/nonexistent/calls']).status, args.join(' ')).not.toBe(0);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 600_000);

it('the replay CLI still runs under vite-node when its own command line cannot be read', () => {
  // A PATH holding only node: `ps` cannot be spawned, so the process command line is unknown. Silence would read as a pass.
  const direct = viteNode('scripts/engine-eval/replayPaidCarrierCassette.ts', [], dirname(process.execPath));
  expect(direct.stderr).toContain('Usage: replayPaidCarrierCassette.ts');
  expect(direct.status).toBe(2);
}, 240_000);

it('a script that imports the replay CLI does not run it when its arguments name the CLI file', async () => {
  await mkdir(join(process.cwd(), '.tmp'), { recursive: true });
  const dir = await mkdtemp(join(process.cwd(), '.tmp', 'cassette-importer-'));
  try {
    const cli = join(process.cwd(), 'scripts/engine-eval/replayPaidCarrierCassette.ts');
    const importer = join(dir, 'importer.ts');
    await writeFile(importer, `import { main } from '${cli}';\nconsole.log(\`imported \${typeof main}\`);\n`);
    for (const named of ['scripts/engine-eval/replayPaidCarrierCassette.ts', cli]) {
      const imported = viteNode(relative(process.cwd(), importer), [named]);
      expect(imported.stdout.trim()).toBe('imported function');
      expect(imported.stderr).not.toContain('Usage:');
      expect(imported.status).toBe(0);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 240_000);

it('the replay CLI prints under vite-node, and a script that imports it does not run it', async () => {
  const direct = viteNode('scripts/engine-eval/replayPaidCarrierCassette.ts');
  expect(direct.stderr).toContain('Usage: replayPaidCarrierCassette.ts');
  expect(direct.status).toBe(2);
  // vite-node only loads files under the project root; .tmp/ is the ignored scratch folder.
  await mkdir(join(process.cwd(), '.tmp'), { recursive: true });
  const dir = await mkdtemp(join(process.cwd(), '.tmp', 'cassette-importer-'));
  try {
    const importer = join(dir, 'importer.ts');
    await writeFile(importer, `import { main } from '${join(process.cwd(), 'scripts/engine-eval/replayPaidCarrierCassette.ts')}';\n`
      + 'console.log(`imported ${typeof main}`);\n');
    const imported = viteNode(relative(process.cwd(), importer));
    expect(imported.stdout.trim()).toBe('imported function');
    expect(imported.stderr).not.toContain('Usage:');
    expect(imported.status).toBe(0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 240_000);
