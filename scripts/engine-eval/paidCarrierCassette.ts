import { readFile, readdir, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { isRecord } from '@/lib/guards';
import type { ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { measureRemovalDraftDefects } from '@/lib/automation/generalImage/sources/removalFloorTrigger';
import { composePaidCarrierResult, pasteBackArea, softZonePastePlane, type GenerativeSoftZone, type PaidCarrierComposition } from '../generalImageWorker/composePaidCarrierResult';
import { createGeminiFrameMapping, cropGeminiFocusWindow, type GeminiFocusWindow } from '../generalImageWorker/geminiFrameMapping';
import type { PaidPatchKind } from '../generalImageWorker/paidPatchPrompt';
import { PAID_REPLAY_REQUEST_FILE } from '../generalImageWorker/paidResponseArchive';
import { parsePasteZone } from '@/lib/automation/generalImage/pasteZone';
import { pasteZonePlanes } from '../generalImageWorker/pasteZonePlanes';

/**
 * A $0 replay cassette is one `call-*` directory of a development paid archive (GENERAL_IMAGE_EVAL_PAID_ARCHIVE; live-task
 * files it under `<out>/paid-responses`). The Gemini adapter files the planes its composition checked
 * (`plane-target-source|target-mask|frame|registration-reference.png`) and `checks-0.json` (verdict, focus window,
 * carrier registration, every regional check value); the archive wrapper files the request side
 * (`replay-request.json` + `replay-source|mask|soft-zone.png`) and the settled output (`replay-result.json` +
 * `replay-result-0.png`). Replaying re-runs `composePaidCarrierResult` (registration checks, drift, detail guard, pixel
 * lock, focus paste) on the current code, then the removal witness, and reports what changed against the recording.
 * Cassettes hold photo-derived pixels: they live outside the repository and are only ever read from a given path.
 *
 * Archives written before the request side existed replay as `regional-only`: the focus window is treated as the whole
 * frame and the prompt is absent, so the regional checks replay but the native paste and prompt-steered detail do not.
 * The worker never sets the collateral gate, task regions or drift mode, so the replay uses their worker defaults.
 */
export interface PaidCarrierVerdict {
  readonly verdict: 'accepted' | 'refused';
  readonly rejectedCheck: string | null;
  readonly message: string | null;
}
export interface PaidCarrierWitnessSummary { readonly defect: boolean; readonly kinds: readonly string[] }
export interface PaidCarrierCassette {
  readonly directory: string;
  readonly fidelity: 'full' | 'regional-only';
  /** False when the archived target planes do not match the native request cropped to the focus window. */
  readonly targetMatchesRequest: boolean | null;
  readonly recorded: PaidCarrierVerdict & { readonly checks: Readonly<Record<string, number | string>>; readonly resultPixels: Uint8Array | null };
  readonly patchKind: PaidPatchKind | null;
  readonly native: { readonly width: number; readonly height: number; readonly source: Uint8Array; readonly mask: Uint8Array | null };
  /** Fresh input copies on every call: the composition zeroes its frame. */
  composition(checkTrace: Record<string, number | string>): PaidCarrierComposition;
}
export interface PaidCarrierCheckDelta { readonly check: string; readonly recorded: number | string | null; readonly replay: number | string | null }
export interface PaidCarrierReplayReport {
  readonly call: string;
  readonly fidelity: PaidCarrierCassette['fidelity'];
  readonly targetMatchesRequest: boolean | null;
  readonly recorded: PaidCarrierVerdict;
  readonly replay: PaidCarrierVerdict & { readonly measurements: Readonly<Record<string, number>> | null; readonly outsideMaskChangedPixels: number | null };
  readonly verdictChanged: boolean;
  readonly rejectedCheckChanged: boolean;
  readonly checkDeltas: readonly PaidCarrierCheckDelta[];
  /** Replay output against the recorded settled output; null when either side refused or no output was recorded. */
  readonly pixels: { readonly changedPixels: number; readonly maxChannelDelta: number } | null;
  readonly witness: { readonly recorded: PaidCarrierWitnessSummary | null; readonly replay: PaidCarrierWitnessSummary | null; readonly changed: boolean } | null;
  /** Fetch attempts during the replay; anything above zero is a defect (the replay must be offline). */
  readonly networkCalls: number;
}

const HELD_OUT = /holdout|heldout|held[-_]out/i;
function admitPath(path: string): string {
  if (HELD_OUT.test(path)) throw new Error('Paid carrier cassettes are never read from held-out paths.');
  return path;
}

async function readPlane(directory: string, file: string | null): Promise<{ width: number; height: number; data: Uint8Array } | null> {
  if (!file) return null;
  try {
    const decoded = await decodePngPixels(await readFile(join(directory, file)));
    return { width: decoded.width, height: decoded.height, data: new Uint8Array(decoded.data) };
  } catch { return null; }
}
async function readJson(directory: string, file: string): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = JSON.parse(await readFile(join(directory, file), 'utf8'));
    return isRecord(parsed) ? parsed : null;
  } catch { return null; }
}
const text = (value: unknown): string | null => typeof value === 'string' ? value : null;

function readChecks(value: unknown): Record<string, number | string> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, number | string] => typeof entry[1] === 'number' || typeof entry[1] === 'string'));
}
function verdictFrom(outcome: string | null, checks: Readonly<Record<string, number | string>>): PaidCarrierVerdict {
  const rejectedCheck = typeof checks.rejectedCheck === 'string' ? checks.rejectedCheck : null;
  return outcome === 'accepted'
    ? { verdict: 'accepted', rejectedCheck, message: null }
    : { verdict: 'refused', rejectedCheck, message: outcome };
}

/** The focus window on the native grid; its carrier mapping only gates admission, so any admitted mapping replays. */
function focusWindow(value: unknown, sourceWidth: number, sourceHeight: number): GeminiFocusWindow | null {
  if (!isRecord(value)) return null;
  const { x, y, width, height } = value;
  if (![x, y, width, height].every(n => typeof n === 'number' && Number.isSafeInteger(n))) return null;
  const w = width as number, h = height as number;
  const fit = Math.min(1, Math.sqrt(2400 * 1792 / (w * h)));
  const mapping = createGeminiFrameMapping(w, h, Math.max(1, Math.floor(w * fit)), Math.max(1, Math.floor(h * fit)));
  return mapping ? { sourceWidth, sourceHeight, x: x as number, y: y as number, width: w, height: h, mapping } : null;
}
function softZoneFor(rgba: Uint8Array, focus: GeminiFocusWindow | null): GenerativeSoftZone {
  const window = focus ? cropGeminiFocusWindow(rgba, focus) : rgba;
  const count = window.length / 4, core = new Uint8Array(count), protectedPixels = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    if (window[i * 4]) core[i] = 255;
    if (window[i * 4 + 1]) protectedPixels[i] = 255;
  }
  const paste = softZonePastePlane(window);
  return { core, protectedPixels, ...(paste ? { paste } : {}) };
}
const samePixels = (a: Uint8Array, b: Uint8Array | null) => b !== null && a.length === b.length && a.every((value, i) => value === b[i]);

export async function loadPaidCarrierCassette(directory: string): Promise<PaidCarrierCassette> {
  admitPath(directory);
  const record = await readJson(directory, 'checks-0.json');
  if (!record) throw new Error(`${basename(directory)}: no composition record (checks-0.json); the call failed before composing.`);
  const [targetSource, targetMask, frame, registrationReference] = await Promise.all(
    ['target-source', 'target-mask', 'frame', 'registration-reference'].map(name => readPlane(directory, `plane-${name}.png`)),
  );
  if (!targetSource || !frame || frame.width !== targetSource.width || frame.height !== targetSource.height) {
    throw new Error(`${basename(directory)}: the target-source and frame planes are missing or disagree.`);
  }
  const checks = readChecks(record.checks);
  const patchKind = (text(record.patchKind) as PaidPatchKind | null) ?? null;
  const regionalPatch = record.regionalPatch === true ? true as const : undefined;
  const carrierRegistration = isRecord(record.carrierRegistration)
    ? record.carrierRegistration as unknown as NonNullable<PaidCarrierComposition['carrierRegistration']> : null;
  const request = await readJson(directory, PAID_REPLAY_REQUEST_FILE);
  const nativeSource = request ? await readPlane(directory, text(request.source)) : null;
  const full = request !== null && nativeSource !== null;
  const nativeMask = full ? await readPlane(directory, text(request.mask)) : null;
  const softZonePlane = full ? await readPlane(directory, text(request.softZone)) : null;
  const width = full ? nativeSource.width : targetSource.width, height = full ? nativeSource.height : targetSource.height;
  const source = full ? nativeSource.data : targetSource.data;
  const mask = full ? nativeMask?.data ?? null : targetMask?.data ?? null;
  const focus = full ? focusWindow(record.focus, width, height) : null;
  if (full && isRecord(record.focus) && !focus) throw new Error(`${basename(directory)}: the recorded focus window cannot be admitted.`);
  let targetMatchesRequest: boolean | null = null;
  if (full) {
    const expectedSource = focus ? cropGeminiFocusWindow(source, focus) : source;
    const expectedMask = mask ? (focus ? cropGeminiFocusWindow(mask, focus) : mask) : null;
    targetMatchesRequest = samePixels(targetSource.data, expectedSource) && (expectedMask === null ? targetMask === null : samePixels(expectedMask, targetMask?.data ?? null));
  }
  const prompt = full ? text(request.prompt) ?? undefined : undefined;
  const resultRecord = await readJson(directory, 'replay-result.json');
  const firstResult = resultRecord && Array.isArray(resultRecord.results) && isRecord(resultRecord.results[0]) ? resultRecord.results[0] : null;
  const resultPlane = firstResult ? await readPlane(directory, text(firstResult.pixels)) : null;
  const sentPasteZone = full ? parsePasteZone(request.pasteZone, width, height) : null;
  const pasteZone = sentPasteZone ? pasteZonePlanes(sentPasteZone, focus) : null;
  const softZone = pasteZone ?? (softZonePlane ? softZoneFor(softZonePlane.data, focus) : null);
  return {
    directory,
    fidelity: full ? 'full' : 'regional-only',
    targetMatchesRequest,
    recorded: { ...verdictFrom(text(record.outcome), checks), checks, resultPixels: resultPlane && resultPlane.width === width && resultPlane.height === height ? resultPlane.data : null },
    patchKind,
    native: { width, height, source, mask },
    composition: checkTrace => ({
      frame: new Uint8Array(frame.data),
      source: new Uint8Array(source),
      width, height,
      ...pasteBackArea({
        mask: mask ? new Uint8Array(mask) : null, focus, width,
        target: { source: new Uint8Array(targetSource.data), mask: targetMask ? new Uint8Array(targetMask.data) : null, width: targetSource.width, height: targetSource.height },
      }, softZone?.paste),
      focus,
      fullFrame: true,
      gateMode: 'off',
      targetRects: null,
      ...(prompt !== undefined ? { prompt } : {}),
      ...(patchKind ? { patchKind } : {}),
      ...(regionalPatch ? { regionalPatch } : {}),
      registrationReference: registrationReference ? new Uint8Array(registrationReference.data) : null,
      carrierRegistration: carrierRegistration ? { ...carrierRegistration } : null,
      ...(softZone ? { softZone } : {}),
      ...(pasteZone ? { follow: pasteZone.follow } : {}),
      ...(record.showDoubts === true ? { showDoubts: true } : {}),
      checkTrace,
    }),
  };
}

/** A call directory (it holds checks-0.json) or an archive root: its direct `call-*` children, never a deeper walk. */
export async function findPaidCarrierCassettes(path: string): Promise<string[]> {
  admitPath(path);
  if ((await stat(join(path, 'checks-0.json')).catch(() => null))?.isFile()) return [path];
  const entries = await readdir(path, { withFileTypes: true });
  const calls = entries.filter(entry => entry.isDirectory() && entry.name.startsWith('call-')).map(entry => join(path, entry.name)).sort();
  const replayable = [];
  for (const call of calls) if ((await stat(join(call, 'checks-0.json')).catch(() => null))?.isFile()) replayable.push(call);
  return replayable;
}

function witnessOf(cassette: PaidCarrierCassette, draft: Uint8Array | null): PaidCarrierWitnessSummary | null {
  const { width, height, source, mask } = cassette.native;
  if (!draft || !mask || (cassette.patchKind !== 'remove' && cassette.patchKind !== 'clean-plate')) return null;
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (mask[(y * width + x) * 4 + 3]! < 128) continue;
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  if (x1 < 0) return null;
  const pad = 32;
  const roi = { x: Math.max(0, x0 - pad), y: Math.max(0, y0 - pad), width: 0, height: 0 };
  roi.width = Math.min(width, x1 + pad + 1) - roi.x;
  roi.height = Math.min(height, y1 + pad + 1) - roi.y;
  const alpha = new Uint8Array(roi.width * roi.height);
  for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) alpha[y * roi.width + x] = mask[((y + roi.y) * width + x + roi.x) * 4 + 3]!;
  const matte: ResolvedMatte = { roi, alpha, band: new Uint8Array(alpha.length), reliable: true };
  const witness = measureRemovalDraftDefects({ before: { width, height, data: source }, draft: { width, height, data: draft }, matte });
  return { defect: witness.defect, kinds: [...witness.kinds] };
}

function checkDeltas(recorded: Readonly<Record<string, number | string>>, replay: Readonly<Record<string, number | string>>): PaidCarrierCheckDelta[] {
  const keys = [...new Set([...Object.keys(recorded), ...Object.keys(replay)])].sort();
  return keys.flatMap(check => {
    const a = recorded[check] ?? null, b = replay[check] ?? null;
    const same = typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= 1e-9 || (Number.isNaN(a) && Number.isNaN(b)) : a === b;
    return same ? [] : [{ check, recorded: a, replay: b }];
  });
}

/**
 * Re-runs the recorded composition on the current code. `compose` is injectable so a lane can replay a candidate
 * change before wiring it. Fetch is replaced for the duration, so a network attempt is counted and refused.
 */
export function replayPaidCarrierCassette(cassette: PaidCarrierCassette, options: { readonly compose?: typeof composePaidCarrierResult } = {}): PaidCarrierReplayReport {
  const compose = options.compose ?? composePaidCarrierResult;
  const trace: Record<string, number | string> = {};
  let networkCalls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (() => { networkCalls++; return Promise.reject(new Error('Paid carrier replay is offline.')); }) as typeof fetch;
  let output: Uint8Array | null = null, measurements: Record<string, number> | null = null, outcome: string;
  try {
    const composed = compose(cassette.composition(trace));
    output = composed.pixels;
    measurements = composed.measurements;
    outcome = 'accepted';
  } catch (error) {
    outcome = error instanceof Error ? error.message : 'failed';
  } finally {
    globalThis.fetch = originalFetch;
  }
  const replay = verdictFrom(outcome, trace);
  const { width, height, source, mask } = cassette.native;
  let outsideMaskChangedPixels: number | null = null;
  if (output && mask && output.length === source.length) {
    outsideMaskChangedPixels = 0;
    for (let i = 0; i < width * height; i++) {
      if (mask[i * 4 + 3]) continue;
      const p = i * 4;
      if (output[p] !== source[p] || output[p + 1] !== source[p + 1] || output[p + 2] !== source[p + 2] || output[p + 3] !== source[p + 3]) outsideMaskChangedPixels++;
    }
  }
  let pixels: PaidCarrierReplayReport['pixels'] = null;
  const recordedPixels = cassette.recorded.resultPixels;
  if (output && recordedPixels && output.length === recordedPixels.length) {
    let changedPixels = 0, maxChannelDelta = 0;
    for (let p = 0; p < output.length; p += 4) {
      let changed = false;
      for (let c = 0; c < 4; c++) {
        const delta = Math.abs(output[p + c]! - recordedPixels[p + c]!);
        if (delta) { changed = true; maxChannelDelta = Math.max(maxChannelDelta, delta); }
      }
      changedPixels += Number(changed);
    }
    pixels = { changedPixels, maxChannelDelta };
  }
  const recordedWitness = witnessOf(cassette, recordedPixels), replayWitness = witnessOf(cassette, output);
  const witness = recordedWitness || replayWitness
    ? { recorded: recordedWitness, replay: replayWitness, changed: JSON.stringify(recordedWitness) !== JSON.stringify(replayWitness) }
    : null;
  return {
    call: basename(cassette.directory),
    fidelity: cassette.fidelity,
    targetMatchesRequest: cassette.targetMatchesRequest,
    recorded: { verdict: cassette.recorded.verdict, rejectedCheck: cassette.recorded.rejectedCheck, message: cassette.recorded.message },
    replay: { ...replay, measurements, outsideMaskChangedPixels },
    verdictChanged: replay.verdict !== cassette.recorded.verdict,
    rejectedCheckChanged: replay.rejectedCheck !== cassette.recorded.rejectedCheck,
    checkDeltas: checkDeltas(cassette.recorded.checks, trace),
    pixels,
    witness,
    networkCalls,
  };
}
