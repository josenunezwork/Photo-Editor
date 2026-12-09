// SYNTHETIC paid-carrier cassettes, generated at run time into a temp dir; only manifest.json (verdicts) is committed.
// The `pipeline-*` cassettes are the live-shaped paidPipelineDryRun scenarios filed through the real Gemini adapter.
// Every pixel is computed from the formulas below: no photograph, crop or receipt is involved, so the bank is safe in the
// public repository. Each cassette is filed by the real archive writer around a fake paid service that composes exactly as
// the Gemini adapter does (same planes, same check record), then its recorded verdict is listed in manifest.json.
// Re-record the manifest deliberately with: PAID_CARRIER_BANK_RECORD=1 npx vite-node scripts/engine-eval/generatePaidCarrierCassetteBank.ts
import { copyFile, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImagePixels, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { composePaidCarrierResult } from '../generalImageWorker/composePaidCarrierResult';
import { createGeminiFrameMapping, cropGeminiFocusWindow, type GeminiFocusWindow } from '../generalImageWorker/geminiFrameMapping';
import { paidCarrierDiagnostics, withPaidResponseArchive } from '../generalImageWorker/paidResponseArchive';
import { loadPaidCarrierCassette, replayPaidCarrierCassette } from './paidCarrierCassette';
import { PAID_PIPELINE_DRY_RUN_SCENARIOS, runPaidPipelineDryRunScenario, type DryRunScenario } from './paidPipelineDryRun';

export const PAID_CARRIER_BANK_DIR = resolve(dirname(fileURLToPath(import.meta.url)), 'fixtures/paidCarrierCassettes');
export const PAID_CARRIER_BANK_MANIFEST = 'manifest.json';

const W = 192, H = 160;
const FOCUS = { x: 16, y: 16, width: 160, height: 128 };
type Pixel = (x: number, y: number) => number;
const inMark = (x: number, y: number) => x >= 84 && x < 108 && y >= 68 && y < 92;
const inMask = (x: number, y: number) => x >= 80 && x < 112 && y >= 64 && y < 96;
const inBowl = (x: number, y: number) => (x - 140) ** 2 + (y - 80) ** 2 < 14 ** 2;
/** A soft shadow tail trailing right of the mark, outside the mask. */
const inTail = (x: number, y: number) => x >= 112 && x < 124 && y >= 70 && y < 90;
const hash = (x: number, y: number, seed: number) => { const n = Math.sin(x * 12.9898 + y * 78.233 + seed * 37.719) * 43758.5453; return n - Math.floor(n); };
const surface = (x: number, y: number) => 120 + Math.round(10 * Math.sin(x / 5) + 8 * Math.cos(y / 4) + 6 * (hash(x, y, 1) - 0.5));
function raster(pixel: Pixel): Uint8Array {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = Math.max(0, Math.min(255, pixel(x, y)));
    data.set([v, Math.max(0, v - 12), Math.max(0, v - 30), 255], (y * W + x) * 4);
  }
  return data;
}
const mask = new Uint8Array(W * H * 4);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (inMask(x, y)) mask.fill(255, (y * W + x) * 4, (y * W + x) * 4 + 4);
const zonePlane = (zone: (x: number, y: number) => boolean) => {
  const plane = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const p = (y * W + x) * 4; plane[p] = zone(x, y) ? 255 : 0; plane[p + 3] = 255; }
  return plane;
};
const focus: GeminiFocusWindow = { sourceWidth: W, sourceHeight: H, ...FOCUS, mapping: createGeminiFrameMapping(FOCUS.width, FOCUS.height, FOCUS.width * 2, FOCUS.height * 2)! };
const jitter = (x: number, y: number) => Math.round(2 * (hash(x, y, 7) - 0.5));
/** A small ring of high-contrast specks inside the mask: invented detail where a clean fill belongs. */
const specks = (x: number, y: number) => {
  for (const [cx, cy] of [[90, 72], [100, 72], [90, 88], [100, 88], [95, 80]]) if ((x - cx) ** 2 + (y - cy) ** 2 <= 5) return true;
  return false;
};

export interface BankScenario {
  readonly name: string;
  readonly describes: string;
  readonly source: Pixel;
  readonly softZone: ((x: number, y: number) => boolean) | null;
  readonly carrier: Pixel;
}
export const BANK_SCENARIOS: readonly BankScenario[] = [
  { name: 'accepted-removal', describes: 'clean return: the dark mark is gone, the bowl beside it is untouched',
    source: (x, y) => inMark(x, y) ? 30 : inBowl(x, y) ? 230 : surface(x, y), softZone: null,
    carrier: (x, y) => (inBowl(x, y) ? 230 : surface(x, y)) + jitter(x, y) },
  { name: 'alignment-outside-mask-refusal', describes: 'the carrier also erased the bowl outside the mask',
    source: (x, y) => inMark(x, y) ? 30 : inBowl(x, y) ? 230 : surface(x, y), softZone: null,
    carrier: (x, y) => surface(x, y) },
  { name: 'soft-zone-shadow-tail', describes: 'a shadow tail beside the mark, covered by the soft zone, is cleaned along with the mark',
    source: (x, y) => inMark(x, y) ? 30 : inTail(x, y) ? 96 : inBowl(x, y) ? 230 : surface(x, y), softZone: (x, y) => inMark(x, y) || inTail(x, y),
    carrier: (x, y) => (inBowl(x, y) ? 230 : surface(x, y)) + jitter(x, y) },
  { name: 'invented-detail-refusal', describes: 'the carrier fills the mark with high-contrast specks (invented hardware-like detail)',
    source: (x, y) => inMark(x, y) ? 30 : inBowl(x, y) ? 230 : surface(x, y), softZone: null,
    carrier: (x, y) => specks(x, y) ? 250 : (inBowl(x, y) ? 230 : surface(x, y)) + jitter(x, y) },
  { name: 'exterior-residual-refusal', describes: 'the carrier brightened the whole upper exterior while leaving the mask neighbourhood matching',
    source: (x, y) => inMark(x, y) ? 30 : inBowl(x, y) ? 230 : surface(x, y), softZone: null,
    carrier: (x, y) => (inBowl(x, y) ? 230 : surface(x, y)) + jitter(x, y) + (y < 50 ? 28 : 0) },
];

const pixels = (data: Uint8Array): GeneralImagePixels => encodeGeneralImagePixels(W, H, data)!;

/** The Gemini adapter's composition step, in shape: planes, compose with a check trace, then the record. */
function fakeGemini(carrierFull: Uint8Array) {
  const carrier = cropGeminiFocusWindow(carrierFull, focus);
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

export interface BankManifestEntry {
  readonly name: string;
  readonly describes: string;
  readonly verdict: 'accepted' | 'refused';
  readonly rejectedCheck: string | null;
}

/** Files one scenario as a cassette directory at `<outDir>/<name>` (without the archive's receipt, which carries a task hash). */
export async function recordBankScenario(scenario: BankScenario, outDir: string): Promise<BankManifestEntry> {
  const root = await mkdtemp(join(tmpdir(), 'paid-bank-'));
  try {
    const request: GeneralImageServiceRequest = {
      version: GENERAL_IMAGE_PROTOCOL, taskId: `bank-${scenario.name}`, intentEpoch: 0, prompt: 'Remove the dark mark.',
      source: { id: 'source', role: 'source', name: 'Photo', ...pixels(raster(scenario.source)) },
      mask: { id: 'mask', role: 'mask', name: 'Mask', ...pixels(mask) },
      maxCostMicros: 500_000, cropOnly: true, patchKind: 'remove', ...(scenario.softZone ? { softZone: pixels(zonePlane(scenario.softZone)) } : {}),
    };
    const service = withPaidResponseArchive(fakeGemini(raster(scenario.carrier)) as never, root, 'gemini');
    await service.imageEdit(request, new AbortController().signal).catch(() => undefined);
    const [call] = await readdir(root);
    const target = join(outDir, scenario.name);
    await rm(target, { recursive: true, force: true });
    await mkdir(target, { recursive: true });
    for (const file of await readdir(join(root, call!))) if (file !== 'receipt.json') await copyFile(join(root, call!, file), join(target, file));
    const recorded = (await loadPaidCarrierCassette(target)).recorded;
    return { name: scenario.name, describes: scenario.describes, verdict: recorded.verdict, rejectedCheck: recorded.rejectedCheck };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

/**
 * Files one live-shaped dry-run scenario (paidPipelineDryRun: the real brief, request, Gemini adapter and composition, with a
 * scripted reply behind a stubbed fetcher) as a cassette at `<outDir>/pipeline-<name>`, through the real archive writer.
 */
export async function recordPipelineScenario(scenario: DryRunScenario, outDir: string): Promise<BankManifestEntry> {
  const root = await mkdtemp(join(tmpdir(), 'paid-bank-pipeline-'));
  try {
    await runPaidPipelineDryRunScenario(scenario, { wrapService: service => withPaidResponseArchive(service, root, 'gemini') });
    const [call] = await readdir(root);
    if (!call) throw new Error(`Dry-run scenario ${scenario.name} filed no paid call.`);
    const name = `pipeline-${scenario.name}`;
    const target = join(outDir, name);
    await rm(target, { recursive: true, force: true });
    await mkdir(target, { recursive: true });
    for (const file of await readdir(join(root, call))) if (file !== 'receipt.json') await copyFile(join(root, call, file), join(target, file));
    const recorded = (await loadPaidCarrierCassette(target)).recorded;
    return { name, describes: scenario.describes, verdict: recorded.verdict, rejectedCheck: recorded.rejectedCheck };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

/** Generates every scenario's cassette under `outDir` (a temp dir: no image is ever committed) and returns the recorded verdicts. */
export async function generateBank(outDir: string): Promise<BankManifestEntry[]> {
  await mkdir(outDir, { recursive: true });
  const entries: BankManifestEntry[] = [];
  for (const scenario of BANK_SCENARIOS) entries.push(await recordBankScenario(scenario, outDir));
  for (const scenario of PAID_PIPELINE_DRY_RUN_SCENARIOS) entries.push(await recordPipelineScenario(scenario, outDir));
  return entries;
}

/** The committed expectation: verdicts only. Re-record it deliberately with PAID_CARRIER_BANK_RECORD=1. */
export async function writeBankManifest(entries: readonly BankManifestEntry[]): Promise<void> {
  await writeFile(join(PAID_CARRIER_BANK_DIR, PAID_CARRIER_BANK_MANIFEST), JSON.stringify({ schema: 1, synthetic: true, cassettes: entries }, null, 2) + '\n');
}

if (process.env.PAID_CARRIER_BANK_RECORD === '1') {
  const work = await mkdtemp(join(tmpdir(), 'paid-bank-record-'));
  try {
    const entries = await generateBank(work);
    await writeBankManifest(entries);
    for (const entry of entries) {
      const report = replayPaidCarrierCassette(await loadPaidCarrierCassette(join(work, entry.name)));
      console.log(`${entry.name}: ${entry.verdict}${entry.rejectedCheck ? `(${entry.rejectedCheck})` : ''} replay-same=${String(!report.verdictChanged && !report.rejectedCheckChanged)}`);
    }
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
