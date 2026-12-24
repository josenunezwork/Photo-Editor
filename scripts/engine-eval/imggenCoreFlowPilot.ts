/**
 * Capped 20-case development pilot harness for paid image generation inside the
 * core remove / add -> blend -> repair flow.
 *
 * Refuses to execute without an explicit --spend-cap, never walks photo folders,
 * rejects any held-out path before opening it, and dispatches live API calls
 * solely through the local ai-keys session wrapper without reading or printing
 * credentials. See docs/engine-loop/plans/imggen-in-core-flow.md.
 */
import { execFile as execFileCallback } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdir, open, readFile, readlink, realpath, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { inflateSync } from 'node:zlib';
import {
  fuseCompositeGenerativeGrounding,
  partitionCompositeGroundingZones,
  type CompositeGenerativeGroundingDiagnostics,
} from '@/lib/automation/generalImage/compositeGenerativeGrounding';
import { compositeDetailTransferPatch, measureOutsideMatteMaxDelta } from '@/lib/automation/generalImage/detailTransfer';
import type { PixelRect, Raster, ResolvedMatte, RgbCrop } from '@/lib/automation/generalImage/layerProgramTypes';
import { projectReplacementMarkOntoCleanPlate } from '@/lib/automation/generalImage/logoPlacement';
import { computeRing, DEFAULT_MATTE_BAND_PX } from '@/lib/automation/generalImage/matteExpr';
import { completePaidMarkFootprint } from '@/lib/automation/generalImage/paidMarkFootprint';
import { detectPaidPatchKind, openAIPaidPatchPrompt, paidPatchPrompt, PaidPatchSubjectError, type PaidPatchKind } from '@/lib/automation/generalImage/paidPatchPrompt';
import {
  compositeWithInwardMaskLock,
  detectBoundarySpillDiscontinuity,
  inwardFeatherWeights,
  verifyCandidatePixelLock,
} from '@/lib/automation/generalImage/pixelLock';
import { screenedPoissonBlend } from '@/lib/automation/generalImage/screenedPoissonBlend';
import { fillMatchRing } from '@/lib/automation/generalImage/sources/fillSource';
import {
  evaluateGeneratedVsLocalDraft,
  type GeneratedSelectionRejectReason,
} from '@/lib/automation/generalImage/sources/generatedDraftSelection';
import { measuredRemovalNeedsPaidPatch } from '@/lib/automation/generalImage/sources/paidPatchCompetition';
import { clampCropToMatte } from '@/lib/automation/generalImage/sources/types';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { isRecord } from '@/lib/guards';
import type { QuadCorners } from '@/lib/homography';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import type { RgbaImage } from '@/lib/marketplace/types';
import {
  createGeminiFrameMapping,
  cropGeminiFocusWindow,
  GEMINI_PASTE_FEATHER_PIXELS,
  mapGeminiFullFrame,
  pasteGeminiFocusWindow,
  pasteGeminiFullFrame,
  planGeminiFocusWindow,
  prepareGeminiFullFrame,
  prepareGeminiFullFrameMask,
  type GeminiFocusWindow,
  type GeminiFrameMapping,
} from '../generalImageWorker/geminiFrameMapping';
import { geminiEditInput, geminiRegionalPromptBytes, geminiThinkingLevelForPatchKind } from '../generalImageWorker/geminiEditInput';
import { geminiHardMaskImageSize, geminiHardMaskRequestBody, readGeminiPngGeometry } from '../generalImageWorker/geminiHardMask';
import { summarizeGeminiResponseEnvelope } from '../generalImageWorker/geminiImageService';
import {
  GEMINI_SAME_PHOTO_REFERENCE_LABEL,
  GEMINI_SAME_PHOTO_REFERENCE_LIMITS,
} from '../generalImageWorker/geminiSelectedReferenceContext';
import { sayRequestLeaves } from '../quality/neverSent';
import { machineSpendLogPath, spendCallKey, spendRunKey } from '../spendTotal/read';
import { recordSpend } from '../spendTotal/record';
import { generativePreservationMode, restoreGenerativeDetail } from '../generalImageWorker/generativeDetailRestoration';
import { correctGenerativeDrift, GENERATIVE_DRIFT_RING_LIMITS } from '../generalImageWorker/generativeDriftCorrection';
import {
  GEMINI_REGIONAL_LOW_MAX_OUTPUT_TOKENS,
  geminiImageActualCost,
  geminiNoImageActualCost,
  geminiRegionalLowCostBound,
  openAIImageActualCost,
  openAIImageCostBound,
  openAIImageInputTokenBound,
  openAIImageTextTokenEstimate,
  openAIImageUsage,
} from '../generalImageWorker/imagePrices';
import { guardGenerativeDetail } from '../generalImageWorker/localDetailGuard';
import { planOpenAIFocusWindow } from '../generalImageWorker/openAIImageService';
import {
  decodePilotCandidateImage,
  registerGeneratedCandidateToCrop,
  type PilotRegistrationMetrics,
  type PilotRegistrationRejectCode,
  type PilotRegistrationTaskClass,
} from './imggenPilotRegistration';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Pilot Configuration and Path Admission — Provider models, case families, development-only paths, and command-line options.
//   2. Spending and Provider Invocation — Reservation ledger and isolated provider command setup.
//   3. Case Routing and Carrier Preparation — Local-preference routing, request payloads, and bounded carrier crops.
//   4. Return Pipeline — Registration, compositing, and quality measurements for returned images.
//   5. Development and Smoke Cases — Dry-run carriers, development banks, and synthetic smoke inputs.
//   6. Provider Requests and Local Alternatives — Escalation, provider transport and usage parsing, and local asset or clean-plate generation.
//   7. Pilot Orchestration and CLI — Receipts, case execution, and the direct command-line entry point.
// Search for "── N." to jump. Readers that parse this file as text: none.

// ── 1. Pilot Configuration and Path Admission ──────────────────────────────────
const execFile = promisify(execFileCallback);

export type PilotProvider = 'gemini' | 'openai';
export type PilotTaskKind = 'remove' | 'replace' | 'add' | 'repair';
export type PilotBankName = 'red-artwork' | 'insertion' | 'damage-repair' | 'smoke';

export const PILOT_HARD_MAX_CAP_USD = 25;
export const SINGLE_CALL_ABORT_MICROS = 500_000;
export const MAX_CALLS_PER_CASE = 2;
export const DEFAULT_PROVIDER_RETRY_BACKOFF_MS = 1_500;
export const SPEND_LEDGER_FILENAME = 'spend-ledger.jsonl';
export const PILOT_RECEIPT_FILENAME = 'pilot-receipt.json';
export const RAW_RESPONSES_DIRNAME = 'raw-responses';

export type PilotProviderErrorClass =
  | 'auth'
  | 'billing'
  | 'rate-limit'
  | 'server-error'
  | 'timeout'
  | 'transport'
  | 'invalid-envelope'
  | 'missing-image'
  | 'content-policy'
  | 'invalid-request'
  | 'unknown';

/** Classifies provider failure reasons into explicit retryable vs terminal error classes. */
export function classifyProviderFailure(
  reason: string | undefined,
  fatalBillingOrAuth = false,
): Readonly<{ readonly errorClass: PilotProviderErrorClass; readonly retryable: boolean }> {
  const raw = (reason ?? '').toLowerCase();
  if (/missing-(?:gemini|openai)-key|http-401|http-403/u.test(raw)) {
    return Object.freeze({ errorClass: 'auth', retryable: false });
  }
  if (/http-402|quota|billing|resource_exhausted|insufficient/u.test(raw)) {
    return Object.freeze({ errorClass: 'billing', retryable: false });
  }
  if (/safety|policy|content-blocked|blocked/u.test(raw)) {
    return Object.freeze({ errorClass: 'content-policy', retryable: false });
  }
  if (/http-429/u.test(raw)) {
    return Object.freeze({ errorClass: 'rate-limit', retryable: !fatalBillingOrAuth });
  }
  if (/http-5\d\d/u.test(raw)) {
    return Object.freeze({ errorClass: 'server-error', retryable: !fatalBillingOrAuth });
  }
  if (/http-4(?:00|04|13|22)/u.test(raw)) {
    return Object.freeze({ errorClass: 'invalid-request', retryable: false });
  }
  if (/timeout|timedout|etimedout|aborterror/u.test(raw)) {
    return Object.freeze({ errorClass: 'timeout', retryable: !fatalBillingOrAuth });
  }
  if (/invalid-envelope/u.test(raw)) {
    return Object.freeze({ errorClass: 'invalid-envelope', retryable: !fatalBillingOrAuth });
  }
  if (/missing-image/u.test(raw)) {
    return Object.freeze({ errorClass: 'missing-image', retryable: !fatalBillingOrAuth });
  }
  if (/provider-exception|fetch failed|econnreset|enotfound|socket|network/u.test(raw)) {
    return Object.freeze({ errorClass: 'transport', retryable: !fatalBillingOrAuth });
  }
  return Object.freeze({ errorClass: 'unknown', retryable: false });
}

/** Families kept local instead of escalating to paid synthesis because local geometry beats generation. */
export const LOCAL_PREFERRED_PILOT_FAMILIES: ReadonlySet<string> = new Set([
  'broken-rail-and-junction',
]);

export const GEMINI_INTERACTIONS_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';
export const GEMINI_API_REVISION = '2026-05-20';
export const OPENAI_IMAGE_EDITS_URL = 'https://api.openai.com/v1/images/edits';
export const AI_KEYS_PROFILE = 'photo-editor';
const AI_KEYS_WRAPPED_ENV = 'IMGGEN_PILOT_AI_KEYS_WRAPPED';

export const DEFAULT_MODELS: Readonly<Record<PilotProvider, string>> = Object.freeze({
  gemini: 'gemini-nano-banana-2.1',
  openai: 'gpt-image-2.6-sunburst',
});

/** Nano Banana 3 rejects max_output_tokens ("not supported for this model", live 2026-12-08); 2.1 and Lite keep the cap. */
export const GEMINI_NANO_BANANA_3_MODEL = 'gemini-nano-banana-3';

export const ADMITTED_MODELS: Readonly<Record<PilotProvider, readonly string[]>> = Object.freeze({
  gemini: Object.freeze(['gemini-nano-banana-2.1', GEMINI_NANO_BANANA_3_MODEL, 'gemini-3.1-flash-lite-image']),
  openai: Object.freeze(['gpt-image-2.6-sunburst', 'gpt-image-2.5-sunburst']),
});

/** Exact 20-case development pilot cohort across the three target banks. */
export const PILOT_CASE_IDS = Object.freeze({
  redArtwork: Object.freeze([
    'v2-catalogue-mask-0086',
    'v2-catalogue-mask-0231',
    'v2-catalogue-mask-0473',
    'v2-catalogue-mask-0756',
    'v2-catalogue-mask-0005',
    'v2-catalogue-mask-0083',
    'v2-catalogue-mask-0403',
    'v2-catalogue-mask-0269',
  ]),
  insertion: Object.freeze([
    '03-mark-replace-0',
    '09-mark-replace-0',
    '04-cutout-composite-blend-0',
    '10-cutout-composite-blend-0',
    '11-surface-graphic-add-0',
    '05-layer-paste-harmonize-0',
  ]),
  damageRepair: Object.freeze([
    'test-vendor-04-broken-rail-and-junction',
    'test-vendor-05-erased-and-duplicated-hardware',
    'test-native-01-knockout-shadow-cloud',
    'test-native-02-silhouette-notch-and-seam-step',
    'test-native-03-wiped-grain-and-rim-halo',
    'test-native-04-clean-sham',
  ]),
});

const GEMINI_1K_CARRIERS: readonly Readonly<{ ratio: string; width: number; height: number }>[] = Object.freeze([
  { ratio: '1:1', width: 1024, height: 1024 },
  { ratio: '5:4', width: 1152, height: 928 },
  { ratio: '4:5', width: 928, height: 1152 },
  { ratio: '4:3', width: 1200, height: 896 },
  { ratio: '3:4', width: 896, height: 1200 },
  { ratio: '3:2', width: 1264, height: 848 },
  { ratio: '2:3', width: 848, height: 1264 },
]);

const FORBIDDEN_PATH_RE = /holdout|heldout|held[-_]out|engine-baselines/iu;

export interface PathGuardCounters {
  reached: number;
  admitted: number;
  rejected: number;
}

export function createPathGuard(): {
  readonly counters: PathGuardCounters;
  resolveDevPath(raw: string, mayCreateLeaf?: boolean): Promise<string>;
} {
  const counters: PathGuardCounters = { reached: 0, admitted: 0, rejected: 0 };

  const assertAllowed = (value: string): void => {
    if (FORBIDDEN_PATH_RE.test(value)) {
      counters.rejected += 1;
      throw new Error('Pilot refuses paths referencing held-out fixtures or baseline registries.');
    }
  };

  async function resolveDevPath(raw: string, mayCreateLeaf = false): Promise<string> {
    counters.reached += 1;
    assertAllowed(raw);
    let candidate = resolve(raw);
    for (let hop = 0; hop < 40; hop += 1) {
      assertAllowed(candidate);
      const parts = candidate.split(sep).filter(Boolean);
      let current: string = sep;
      let redirected = false;
      for (let index = 0; index < parts.length; index += 1) {
        const parent = current;
        current = join(parent, parts[index]!);
        const info = await lstat(current).catch((error: NodeJS.ErrnoException) => {
          if (mayCreateLeaf && index === parts.length - 1 && error.code === 'ENOENT') return null;
          throw error;
        });
        if (!info) continue;
        if (info.isSymbolicLink()) {
          const target = await readlink(current);
          assertAllowed(target);
          candidate = resolve(isAbsolute(target) ? target : resolve(parent, target), ...parts.slice(index + 1));
          redirected = true;
          break;
        }
      }
      if (redirected) continue;
      const finalPath = mayCreateLeaf
        ? join(await realpath(dirname(candidate)), parts.at(-1)!)
        : await realpath(candidate);
      assertAllowed(finalPath);
      counters.admitted += 1;
      return finalPath;
    }
    counters.rejected += 1;
    throw new Error('Pilot path exceeded maximum symbolic-link redirects.');
  }

  return { counters, resolveDevPath };
}

export interface PilotCliOptions {
  readonly mode: 'dry-run' | 'live' | 'internal-single-call';
  readonly spendCapUsd: number;
  readonly spendCapMicros: number;
  readonly provider: PilotProvider;
  readonly model: string;
  readonly insertionBankDir: string | null;
  readonly damageBankDir: string | null;
  readonly redBankDir: string | null;
  readonly smokeOffline: boolean;
  readonly outDir: string | null;
  readonly maxCases: number | null;
}

export function parsePilotCliArgs(argv: readonly string[]): PilotCliOptions {
  if (argv.includes('--internal-single-call')) {
    return Object.freeze({
      mode: 'internal-single-call',
      spendCapUsd: 0,
      spendCapMicros: 0,
      provider: 'gemini',
      model: DEFAULT_MODELS.gemini,
      insertionBankDir: null,
      damageBankDir: null,
      redBankDir: null,
      smokeOffline: false,
      outDir: null,
      maxCases: null,
    });
  }

  let spendCapRaw: string | null = null;
  let live = false;
  let dryRun = false;
  let provider: PilotProvider = 'gemini';
  let modelOverride: string | null = null;
  let insertionBankDir: string | null = null;
  let damageBankDir: string | null = null;
  let redBankDir: string | null = null;
  let smokeOffline = false;
  let outDir: string | null = null;
  let maxCases: number | null = null;

  const nextValue = (index: number, flag: string): string => {
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new Error(`Missing value for ${flag}.`);
    }
    return value;
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--spend-cap') {
      spendCapRaw = nextValue(i, arg);
      i += 1;
    } else if (arg.startsWith('--spend-cap=')) {
      spendCapRaw = arg.slice('--spend-cap='.length);
    } else if (arg === '--live') {
      live = true;
    } else if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--provider') {
      const value = nextValue(i, arg);
      if (value !== 'gemini' && value !== 'openai') {
        throw new Error(`Unsupported --provider "${value}"; expected gemini or openai.`);
      }
      provider = value;
      i += 1;
    } else if (arg === '--model') {
      modelOverride = nextValue(i, arg);
      i += 1;
    } else if (arg === '--insertion-bank') {
      insertionBankDir = nextValue(i, arg);
      i += 1;
    } else if (arg === '--damage-bank') {
      damageBankDir = nextValue(i, arg);
      i += 1;
    } else if (arg === '--red-bank') {
      redBankDir = nextValue(i, arg);
      i += 1;
    } else if (arg === '--smoke-offline') {
      smokeOffline = true;
    } else if (arg === '--out') {
      outDir = nextValue(i, arg);
      i += 1;
    } else if (arg === '--max-cases') {
      const parsed = Number(nextValue(i, arg));
      if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 20) {
        throw new Error('--max-cases must be an integer between 1 and 20.');
      }
      maxCases = parsed;
      i += 1;
    } else {
      throw new Error(`Unknown option "${arg}".`);
    }
  }

  if (live && dryRun) {
    throw new Error('Cannot combine --live and --dry-run.');
  }
  if (spendCapRaw === null || spendCapRaw.trim() === '') {
    throw new Error('Refusing to run without an explicit --spend-cap <USD> ceiling.');
  }
  const spendCapUsd = Number(spendCapRaw);
  if (!Number.isFinite(spendCapUsd) || spendCapUsd <= 0 || spendCapUsd > PILOT_HARD_MAX_CAP_USD) {
    throw new Error(`--spend-cap must be a finite USD amount in (0, ${PILOT_HARD_MAX_CAP_USD}].`);
  }
  const spendCapMicros = Math.floor(spendCapUsd * 1_000_000);
  if (spendCapMicros < 1) {
    throw new Error('--spend-cap must be at least $0.000001.');
  }
  const model = modelOverride ?? DEFAULT_MODELS[provider];
  if (!ADMITTED_MODELS[provider].includes(model)) {
    throw new Error(`Model "${model}" is not admitted for provider "${provider}".`);
  }
  if (!smokeOffline && !insertionBankDir && !damageBankDir && !redBankDir) {
    throw new Error('Provide at least one dev bank (--insertion-bank, --damage-bank, --red-bank) or --smoke-offline.');
  }
  if (live && smokeOffline) {
    throw new Error('--smoke-offline is restricted to --dry-run.');
  }

  return Object.freeze({
    mode: live ? 'live' : 'dry-run',
    spendCapUsd,
    spendCapMicros,
    provider,
    model,
    insertionBankDir,
    damageBankDir,
    redBankDir,
    smokeOffline,
    outDir,
    maxCases,
  });
}

// ── 2. Spending and Provider Invocation ────────────────────────────────────────
export interface SpendLedgerSnapshot {
  readonly spendCapMicros: number;
  readonly settledMicros: number;
  readonly openReservedMicros: number;
  readonly callCount: number;
  readonly overCapStopped: boolean;
  readonly earlyStopReason: 'spend-cap-reached' | 'single-call-overage-stop' | null;
  readonly reservedCount: number;
  readonly settledCount: number;
  readonly evaluatedEscalations: number;
  readonly guardRejectedEscalations: number;
  readonly improvedEscalations: number;
  readonly collateralViolations: number;
}

export interface PilotSpendLedgerEntry {
  readonly timestamp: string;
  readonly event: 'call-reserved' | 'call-settled' | 'case-outcome';
  readonly mode: 'dry-run' | 'live';
  readonly provider: PilotProvider;
  readonly model: string;
  readonly caseId: string;
  readonly bank: PilotBankName;
  readonly callIndex: number;
  readonly reservationId: number;
  readonly reservedMicros: number;
  readonly settledMicros: number | null;
  readonly costStatus: 'reserved' | 'actual' | 'upper-bound' | 'no-charge-reported' | 'dry-run';
  readonly reportedUsage: Readonly<Record<string, number>> | null;
  readonly outcome: string;
  readonly reason: string | null;
  readonly errorClass?: PilotProviderErrorClass | null;
  readonly cumulativeSettledMicros: number;
  readonly openReservedMicros: number;
  readonly spendCapMicros: number;
}

/** Appends one JSONL spend-ledger receipt line and fsyncs immediately so an abort never loses spend. */
export async function appendSpendLedgerEntry(filePath: string, entry: PilotSpendLedgerEntry): Promise<void> {
  const handle = await open(filePath, 'a', 0o600);
  try {
    await handle.writeFile(`${JSON.stringify(entry)}\n`, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
}

export class PilotSpendLedger {
  readonly spendCapMicros: number;
  private settledMicros = 0;
  private openReservations = new Map<number, number>();
  private nextId = 1;
  private callCount = 0;
  private overCapStopped = false;
  private earlyStopReason: 'spend-cap-reached' | 'single-call-overage-stop' | null = null;
  private evaluatedEscalations = 0;
  private guardRejectedEscalations = 0;
  private improvedEscalations = 0;
  private collateralViolations = 0;
  private reservedCount = 0;
  private settledCount = 0;

  constructor(spendCapMicros: number) {
    if (!Number.isSafeInteger(spendCapMicros) || spendCapMicros < 1) {
      throw new RangeError('Spend cap in micro-dollars must be a positive safe integer.');
    }
    this.spendCapMicros = spendCapMicros;
  }

  get openReservedMicros(): number {
    let total = 0;
    for (const amount of this.openReservations.values()) total += amount;
    return total;
  }

  get stopReason(): 'spend-cap-reached' | 'single-call-overage-stop' | null {
    return this.earlyStopReason;
  }

  canAfford(quoteMicros: number): boolean {
    if (!Number.isSafeInteger(quoteMicros) || quoteMicros < 0) return false;
    if (this.overCapStopped || this.earlyStopReason !== null) return false;
    return this.settledMicros + this.openReservedMicros + quoteMicros <= this.spendCapMicros;
  }

  reserve(quoteMicros: number): { readonly ok: true; readonly id: number } | { readonly ok: false; readonly reason: string } {
    if (!Number.isSafeInteger(quoteMicros) || quoteMicros < 0) {
      return { ok: false, reason: 'invalid-quote' };
    }
    if (this.overCapStopped) {
      return { ok: false, reason: 'single-call-overage-stop' };
    }
    if (this.earlyStopReason !== null) {
      return { ok: false, reason: this.earlyStopReason };
    }
    if (this.settledMicros + this.openReservedMicros + quoteMicros > this.spendCapMicros) {
      this.earlyStopReason = 'spend-cap-reached';
      return { ok: false, reason: 'spend-cap-reached' };
    }
    const id = this.nextId++;
    this.openReservations.set(id, quoteMicros);
    this.reservedCount += 1;
    this.callCount += 1;
    return { ok: true, id };
  }

  settle(reservationId: number, actualMicros: number): void {
    if (!this.openReservations.has(reservationId)) {
      throw new Error(`Unknown spend reservation ${String(reservationId)}.`);
    }
    const clamped = Math.max(0, Math.ceil(actualMicros));
    this.openReservations.delete(reservationId);
    this.settledMicros += clamped;
    this.settledCount += 1;
    if (clamped > SINGLE_CALL_ABORT_MICROS) {
      this.overCapStopped = true;
      this.earlyStopReason = 'single-call-overage-stop';
    }
  }

  /**
   * Records per-case diagnostic outcomes without halting subsequent cases:
   * only the spend cap or the single-call $0.50 overage abort stops the pilot run.
   */
  recordEscalationOutcome(outcome: Readonly<{
    collateralViolation: boolean;
    transportOrGuardFailed: boolean;
    improvedOverIncumbent: boolean;
  }>): void {
    this.evaluatedEscalations += 1;
    if (outcome.collateralViolation) {
      this.collateralViolations += 1;
    }
    if (outcome.transportOrGuardFailed) {
      this.guardRejectedEscalations += 1;
    }
    if (outcome.improvedOverIncumbent) {
      this.improvedEscalations += 1;
    }
  }

  snapshot(): SpendLedgerSnapshot {
    return Object.freeze({
      spendCapMicros: this.spendCapMicros,
      settledMicros: this.settledMicros,
      openReservedMicros: this.openReservedMicros,
      callCount: this.callCount,
      overCapStopped: this.overCapStopped,
      earlyStopReason: this.earlyStopReason,
      reservedCount: this.reservedCount,
      settledCount: this.settledCount,
      evaluatedEscalations: this.evaluatedEscalations,
      guardRejectedEscalations: this.guardRejectedEscalations,
      improvedEscalations: this.improvedEscalations,
      collateralViolations: this.collateralViolations,
    });
  }
}

export interface AiKeysCommandSpec {
  readonly executable: string;
  readonly args: readonly string[];
  readonly alias: PilotProvider;
}

/** Builds the sole sanctioned ai-keys invocation; never passes or exposes credentials in argv. */
export function buildAiKeysCommand(
  provider: PilotProvider,
  scriptPath: string,
  homeDir = homedir(),
): AiKeysCommandSpec {
  const sessionNode = join(homeDir, '.config', 'ai-keys', 'session-node');
  const sessionCli = join(homeDir, '.config', 'ai-keys', 'session', 'cli.mjs');
  const alias: PilotProvider = provider === 'openai' ? 'openai' : 'gemini';
  return Object.freeze({
    executable: sessionNode,
    args: Object.freeze([
      sessionCli,
      'run',
      '--profile',
      AI_KEYS_PROFILE,
      '--aliases',
      alias,
      '--',
      'npx',
      '--no-install',
      'vite-node',
      '--script',
      scriptPath,
      '--internal-single-call',
    ]),
    alias,
  });
}

/** Strips provider keys from child env so only the ai-keys wrapper injects credentials. */
export function sanitizedOrchestratorEnv(baseEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(baseEnv)) {
    if (value === undefined) continue;
    if (/^(GEMINI|GOOGLE|OPENAI)_API_KEY$/iu.test(key)) continue;
    clean[key] = value;
  }
  clean[AI_KEYS_WRAPPED_ENV] = '1';
  return clean;
}

// ── 3. Case Routing and Carrier Preparation ────────────────────────────────────
export interface PilotCase {
  readonly id: string;
  readonly bank: PilotBankName;
  readonly family: string;
  readonly taskKind: PilotTaskKind;
  readonly isCleanSham: boolean;
  readonly promptDetail: string;
  readonly source: Raster;
  readonly incumbent: Raster;
  readonly truth: Raster | null;
  readonly authorized: Uint8Array;
  readonly protectedMask: Uint8Array;
  readonly defectMask: Uint8Array;
  readonly subjectMask?: Uint8Array;
  readonly floorMask?: Uint8Array;
  readonly asset?: RgbaImage;
  readonly placementCorners?: QuadCorners;
  readonly nativeSourceSize: readonly [number, number];
  readonly landmarks: readonly PixelRect[];
}

export function hasExplicitSurfaceAsset(
  pilotCase: Pick<PilotCase, 'asset' | 'placementCorners'>,
): pilotCase is PilotCase & { readonly asset: RgbaImage; readonly placementCorners: QuadCorners } {
  return pilotCase.asset !== undefined && pilotCase.placementCorners !== undefined;
}

export function isG07CompositeFamily(pilotCase: Pick<PilotCase, 'family' | 'subjectMask' | 'asset' | 'placementCorners'>): boolean {
  if (pilotCase.family === 'surface-graphic-add' && hasExplicitSurfaceAsset(pilotCase)) {
    return false;
  }
  return (pilotCase.family === 'cutout-composite-blend' || pilotCase.family === 'surface-graphic-add')
    && pilotCase.subjectMask !== undefined
    && pilotCase.subjectMask.some(Boolean);
}

export function resolvePilotRegistrationTaskClass(
  pilotCase: Pick<PilotCase, 'family' | 'taskKind'>,
): PilotRegistrationTaskClass {
  if (pilotCase.family === 'cutout-composite-blend') return 'composite';
  return pilotCase.taskKind;
}

export function shouldKeepCaseLocal(pilotCase: Pick<PilotCase, 'family' | 'asset' | 'placementCorners'>): boolean {
  return LOCAL_PREFERRED_PILOT_FAMILIES.has(pilotCase.family);
}

export interface SingleCallSamePhotoReference {
  readonly pngBase64: string;
  readonly width: number;
  readonly height: number;
  readonly rect: PixelRect;
  readonly sourcePixelSha256: string;
  readonly pixelSha256: string;
}

export interface SingleCallPayload {
  readonly provider: PilotProvider;
  readonly model: string;
  readonly prompt: string;
  readonly patchKind?: PaidPatchKind;
  readonly sourcePngBase64: string;
  readonly maskPngBase64: string;
  readonly samePhotoReference?: SingleCallSamePhotoReference;
  readonly carrierWidth: number;
  readonly carrierHeight: number;
  readonly ratio: string;
  readonly imageSize: '1K' | '2K';
  readonly quality: 'low' | 'high';
  /**
   * Nano Banana 3 tagged hard mask: `sourcePngBase64` is the opaque crop at its own size (`carrierWidth` x
   * `carrierHeight`), `maskPngBase64` the black and white mask on the same grid, and `ratio` is not sent.
   */
  readonly hardMask?: true;
}

export interface SingleCallReply {
  readonly ok: boolean;
  readonly mimeType?: 'image/jpeg' | 'image/png';
  readonly imageBase64?: string;
  readonly chargedMicros: number;
  readonly costStatus: 'actual' | 'upper-bound' | 'no-charge-reported';
  readonly reportedUsage?: Readonly<Record<string, number>> | null;
  readonly fatalBillingOrAuth?: boolean;
  readonly errorReason?: string;
  readonly errorClass?: PilotProviderErrorClass;
  readonly upstreamErrorCode?: string;
  readonly finishReason?: string;
  readonly stepSummary?: string;
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function alphaToRgbaMask(alpha: Uint8Array, width: number, height: number): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < alpha.length; i += 1) {
    rgba[i * 4 + 3] = alpha[i]!;
  }
  return rgba;
}

function externalOpenAIMask(rgbaMask: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  out.fill(255);
  for (let i = 0; i < width * height; i += 1) {
    out[i * 4 + 3] = rgbaMask[i * 4 + 3]! > 0 ? 0 : 255;
  }
  return out;
}

function selectPreCroppedCarrier(width: number, height: number, provider: PilotProvider): {
  readonly ratio: string;
  readonly width: number;
  readonly height: number;
  readonly mapping: GeminiFrameMapping;
} {
  const candidates = provider === 'openai'
    ? [
        { ratio: '1:1', width: 1024, height: 1024 },
        { ratio: '3:2', width: 1536, height: 1024 },
        { ratio: '2:3', width: 1024, height: 1536 },
      ]
    : GEMINI_1K_CARRIERS;
  const targetAspect = width / height;
  const sorted = [...candidates]
    .map(canvas => ({ canvas, mapping: createGeminiFrameMapping(width, height, canvas.width, canvas.height) }))
    .filter((entry): entry is { canvas: (typeof candidates)[number]; mapping: GeminiFrameMapping } => entry.mapping !== null)
    .sort((a, b) => {
      const da = Math.abs(Math.log(a.canvas.width / a.canvas.height / targetAspect));
      const db = Math.abs(Math.log(b.canvas.width / b.canvas.height / targetAspect));
      return da - db || a.canvas.width * a.canvas.height - b.canvas.width * b.canvas.height;
    });
  const chosen = sorted[0];
  if (!chosen) {
    throw new Error(`No admitted carrier fits ${width}x${height}.`);
  }
  return { ...chosen.canvas, mapping: chosen.mapping };
}

function pilotPatchKind(pilotCase: PilotCase): PaidPatchKind {
  if (pilotCase.family === 'mark-replace' && hasExplicitSurfaceAsset(pilotCase)) return 'clean-plate';
  if (pilotCase.family === 'cutout-composite-blend' && isG07CompositeFamily(pilotCase)) return 'composite-relight';
  if (pilotCase.family === 'layer-paste-harmonize') return 'paste-harmonize';
  if (pilotCase.taskKind === 'remove') return 'remove';
  if (pilotCase.taskKind === 'repair') return 'surgical-repair';
  return 'add-integrate';
}

export interface PreparedCarrierPlan {
  readonly focus: GeminiFocusWindow | null;
  readonly mapping: GeminiFrameMapping;
  readonly ratio: string;
  readonly carrierWidth: number;
  readonly carrierHeight: number;
  readonly cropSource: Uint8Array;
  readonly cropMaskRgba: Uint8Array;
  readonly cropWidth: number;
  readonly cropHeight: number;
  readonly quoteMicros: number;
  readonly prompt: string;
  readonly patchKind: PaidPatchKind;
}

export function preparePilotCarrier(
  pilotCase: PilotCase,
  completedAlpha: Uint8Array,
  provider: PilotProvider,
  model: string,
): PreparedCarrierPlan | null {
  const { width, height, data: sourceData } = pilotCase.source;
  const maskRgba = alphaToRgbaMask(completedAlpha, width, height);
  const isPreCroppedBankRoi = width <= 512 && height <= 512;

  let focus: GeminiFocusWindow | null = null;
  let mapping: GeminiFrameMapping;
  let ratio = '1:1';
  let carrierWidth: number;
  let carrierHeight: number;

  if (isPreCroppedBankRoi) {
    const carrier = selectPreCroppedCarrier(width, height, provider);
    mapping = carrier.mapping;
    ratio = carrier.ratio;
    carrierWidth = carrier.width;
    carrierHeight = carrier.height;
  } else if (provider === 'openai') {
    focus = planOpenAIFocusWindow(maskRgba, width, height, { width: 1024, height: 1024 }, true);
    if (!focus) return null;
    mapping = focus.mapping;
    carrierWidth = mapping.carrierWidth;
    carrierHeight = mapping.carrierHeight;
    ratio = carrierWidth === carrierHeight ? '1:1' : carrierWidth > carrierHeight ? '3:2' : '2:3';
  } else {
    let best: { readonly focus: GeminiFocusWindow; readonly ratio: string } | null = null;
    for (const canvas of GEMINI_1K_CARRIERS) {
      const candidateFocus = planGeminiFocusWindow(maskRgba, width, height, canvas.width, canvas.height, { width: 1024, height: 1024 }, true);
      if (!candidateFocus) continue;
      if (!best || canvas.width * canvas.height < best.focus.mapping.carrierWidth * best.focus.mapping.carrierHeight) {
        best = { focus: candidateFocus, ratio: canvas.ratio };
      }
    }
    if (!best) return null;
    focus = best.focus;
    mapping = focus.mapping;
    ratio = best.ratio;
    carrierWidth = mapping.carrierWidth;
    carrierHeight = mapping.carrierHeight;
  }

  const kind = pilotPatchKind(pilotCase);
  const thinkingLevel = geminiThinkingLevelForPatchKind(kind, true);
  const brief = paidPatchPrompt({
    kind, width: carrierWidth, height: carrierHeight, detail: pilotCase.promptDetail,
    defectKind: kind === 'surgical-repair' ? pilotCase.family : undefined,
  });
  const prompt = provider === 'openai' ? openAIPaidPatchPrompt(brief) : brief;
  const cropSource = focus ? cropGeminiFocusWindow(sourceData, focus) : sourceData.slice();
  const cropMaskRgba = focus ? cropGeminiFocusWindow(maskRgba, focus) : maskRgba.slice();
  const cropWidth = focus ? focus.width : width;
  const cropHeight = focus ? focus.height : height;

  const quoteMicros = provider === 'gemini'
    ? geminiRegionalLowCostBound(model, carrierWidth, carrierHeight, geminiRegionalPromptBytes(carrierWidth, carrierHeight, prompt), thinkingLevel)
    : (() => {
        const inputTokens = openAIImageInputTokenBound({
          model,
          prompt,
          images: [
            { width: carrierWidth, height: carrierHeight },
            { width: carrierWidth, height: carrierHeight },
          ],
        });
        if (inputTokens === null) return null;
        return openAIImageCostBound({
          model,
          width: carrierWidth,
          height: carrierHeight,
          quality: 'high',
          count: 1,
          inputTokens,
          textInputTokens: openAIImageTextTokenEstimate(prompt),
          partialImages: 0,
        });
      })();

  if (quoteMicros === null) {
    throw new Error(`No reviewed price bound for ${provider}/${model}.`);
  }

  return {
    focus,
    mapping,
    ratio,
    carrierWidth,
    carrierHeight,
    cropSource,
    cropMaskRgba,
    cropWidth,
    cropHeight,
    quoteMicros,
    prompt,
    patchKind: kind,
  };
}

// ── 4. Return Pipeline ─────────────────────────────────────────────────────────
function rgbMae(a: Raster, b: Raster, mask: Uint8Array): number {
  let sum = 0;
  let count = 0;
  for (let i = 0; i < mask.length; i += 1) {
    if (!mask[i]) continue;
    const p = i * 4;
    sum += (Math.abs(a.data[p]! - b.data[p]!)
      + Math.abs(a.data[p + 1]! - b.data[p + 1]!)
      + Math.abs(a.data[p + 2]! - b.data[p + 2]!)) / 3;
    count += 1;
  }
  return count > 0 ? Math.round((sum / count) * 10_000) / 10_000 : 0;
}

function alphaMaxDelta(before: Raster, after: Raster): number {
  let maxDelta = 0;
  for (let i = 3; i < before.data.length; i += 4) {
    const delta = Math.abs(after.data[i]! - before.data[i]!);
    if (delta > maxDelta) maxDelta = delta;
  }
  return maxDelta;
}

export type PilotSelectionReason =
  | GeneratedSelectionRejectReason
  | 'paid-measurably-better'
  | 'registration-rejected'
  | 'boundary-spill-rejected'
  | 'pixel-lock-violated'
  | 'g06-local-projected';

export interface CoreFlowReturnMetrics {
  readonly alignedOk: boolean;
  readonly rejectedReason: string | null;
  readonly rejectedReasonCode: PilotRegistrationRejectCode | null;
  readonly rejectedDetail: string | null;
  readonly registration: PilotRegistrationMetrics;
  readonly g07Grounded: boolean;
  readonly g07Diagnostics: CompositeGenerativeGroundingDiagnostics | null;
  readonly selectionWinner: 'paid' | 'local';
  readonly selectionReason: PilotSelectionReason;
  readonly selectionImprovement: number | null;
  readonly localTruthFreeScore: number | null;
  readonly paidTruthFreeScore: number | null;
  readonly localMae: number | null;
  readonly paidAlignedMae: number | null;
  readonly paidB13Mae: number | null;
  readonly paidFinalMae: number | null;
  readonly outsideAuthorizedMaxDelta: number;
  readonly alphaDeltaMax: number;
  readonly hallucinationFlagged: boolean;
  readonly landmarksCorrupted: number;
  readonly b13BoundarySamples: number;
  readonly b13DrivenSamples: number;
  readonly appliedGrainSigma: number;
  readonly finalRaster: Raster;
}

function buildCompositeMasksForPilot(pilotCase: PilotCase): Readonly<{
  permission: Uint8Array;
  subjectAlpha: Uint8Array;
  floorAlpha: Uint8Array;
  registrationEditableMask: Uint8Array;
}> {
  const { width, height } = pilotCase.source;
  const count = width * height;
  const permission = new Uint8Array(count);
  const subjectAlpha = new Uint8Array(count);
  const floorAlpha = new Uint8Array(count);
  const hasExplicitFloor = pilotCase.floorMask !== undefined && pilotCase.floorMask.some(Boolean);
  for (let i = 0; i < count; i += 1) {
    const allowed = pilotCase.authorized[i]! > 0 && !pilotCase.protectedMask[i];
    if (!allowed) continue;
    permission[i] = 255;
    const subj = pilotCase.subjectMask?.[i] ?? 0;
    subjectAlpha[i] = subj;
    if (hasExplicitFloor) {
      floorAlpha[i] = pilotCase.floorMask![i]! > 0 ? 255 : 0;
    } else if (subj === 0) {
      floorAlpha[i] = 255;
    }
  }
  const zones = partitionCompositeGroundingZones(width, height, subjectAlpha, floorAlpha, permission);
  return {
    permission,
    subjectAlpha,
    floorAlpha,
    registrationEditableMask: zones.registrationEditableMask,
  };
}

/**
 * Runs the full post-return core flow:
 * register returned candidate -> (G07 locked-subject irradiance ratio + floor shadow path for
 * cutout-composite-blend & surface-graphic-add, or ring drift match -> detail restore/guard ->
 * pixel lock + spill check -> B13 screened-Poisson blend -> match-grain repair) -> hard pixel-lock
 * & hallucination verification.
 * Returns a structured rejection (never throwing) when alignment, spill, or lock checks reject the candidate.
 */
export function applyCoreFlowReturnPipeline(input: Readonly<{
  pilotCase: PilotCase;
  completedAlpha: Uint8Array;
  anchorExcludeAlpha?: Uint8Array;
  plan: PreparedCarrierPlan;
  carrierCandidateRgba: Uint8Array;
  candidateWidth?: number;
  candidateHeight?: number;
  prompt: string;
  /** Optional local clean-plate incumbent when comparing a paid clean-plate before local asset paste. */
  localComparisonRaster?: Raster;
  /** True when evaluating a G06 clean-plate return prior to deterministic local asset projection. */
  cleanPlateMode?: boolean;
}>): CoreFlowReturnMetrics {
  const { pilotCase, completedAlpha, plan, carrierCandidateRgba, prompt, cleanPlateMode = false } = input;
  const candidateWidth = input.candidateWidth ?? plan.carrierWidth;
  const candidateHeight = input.candidateHeight ?? plan.carrierHeight;
  const { width, height, data: sourceData } = pilotCase.source;
  const localComparison = input.localComparisonRaster ?? pilotCase.incumbent;
  const fullMaskRgba = alphaToRgbaMask(completedAlpha, width, height);
  const transportedSource = prepareGeminiFullFrame(plan.cropSource, plan.mapping);
  const registrationReference = mapGeminiFullFrame(transportedSource, plan.mapping);
  const evalMask = pilotCase.defectMask.some(Boolean) ? pilotCase.defectMask : completedAlpha;
  const truth = pilotCase.truth;
  const localMae = truth ? rgbMae(pilotCase.incumbent, truth, evalMask) : null;

  const useG07 = !cleanPlateMode && isG07CompositeFamily(pilotCase);
  const taskClass = cleanPlateMode ? 'remove' : resolvePilotRegistrationTaskClass(pilotCase);
  const compositeMasks = useG07 ? buildCompositeMasksForPilot(pilotCase) : null;

  // For cutout-composite-blend, lock the eroded subject interior as unmasked (0) registration anchors
  // while checking maskInBounds against the full editable region.
  const effectiveAnchorExcludeFull = input.anchorExcludeAlpha
    ?? (pilotCase.family === 'cutout-composite-blend' && compositeMasks
      ? compositeMasks.registrationEditableMask
      : undefined);
  const cropAnchorExcludeMask = effectiveAnchorExcludeFull
    ? (plan.focus
        ? cropGeminiFocusWindow(alphaToRgbaMask(effectiveAnchorExcludeFull, width, height), plan.focus)
        : alphaToRgbaMask(effectiveAnchorExcludeFull, width, height))
    : undefined;
  const cropEditableMaskRgba = pilotCase.family === 'cutout-composite-blend' && compositeMasks
    ? (plan.focus
        ? cropGeminiFocusWindow(alphaToRgbaMask(compositeMasks.permission, width, height), plan.focus)
        : alphaToRgbaMask(compositeMasks.permission, width, height))
    : plan.cropMaskRgba;

  const registration = registerGeneratedCandidateToCrop({
    candidate: carrierCandidateRgba,
    candidateWidth,
    candidateHeight,
    reference: registrationReference,
    mask: cropEditableMaskRgba,
    anchorExcludeMask: cropAnchorExcludeMask,
    taskClass,
    targetWidth: plan.cropWidth,
    targetHeight: plan.cropHeight,
    expectedCarrierWidth: plan.carrierWidth,
    expectedCarrierHeight: plan.carrierHeight,
  });

  if (!registration.ok || !registration.pixels) {
    transportedSource.fill(0);
    return {
      alignedOk: false,
      rejectedReason: registration.reason ?? 'misaligned-candidate',
      rejectedReasonCode: registration.reasonCode,
      rejectedDetail: registration.detail,
      registration: registration.metrics,
      g07Grounded: false,
      g07Diagnostics: null,
      selectionWinner: 'local',
      selectionReason: 'registration-rejected',
      selectionImprovement: null,
      localTruthFreeScore: null,
      paidTruthFreeScore: null,
      localMae,
      paidAlignedMae: null,
      paidB13Mae: null,
      paidFinalMae: null,
      outsideAuthorizedMaxDelta: 0,
      alphaDeltaMax: 0,
      hallucinationFlagged: false,
      landmarksCorrupted: 0,
      b13BoundarySamples: 0,
      b13DrivenSamples: 0,
      appliedGrainSigma: 0,
      finalRaster: pilotCase.incumbent,
    };
  }

  if (useG07 && compositeMasks) {
    const alignedCrop = registration.pixels;
    let driftCrop: Uint8Array | null = null;
    let alignedFullPixels: Uint8Array;
    const isSurfaceGraphicAdd = pilotCase.family === 'surface-graphic-add';
    try {
      let cropForG07 = alignedCrop;
      if (isSurfaceGraphicAdd) {
        // Remove global exposure/CCT carrier drift measured strictly on the unmasked exterior ring
        // before seeding G07 with the newly added graphic.
        const drift = correctGenerativeDrift(plan.cropSource, alignedCrop, plan.cropMaskRgba, plan.cropWidth, plan.cropHeight, {
          apply: true,
          ringOnly: true,
          maxDeltaL: GENERATIVE_DRIFT_RING_LIMITS.maxDeltaL,
          maxDeltaChroma: GENERATIVE_DRIFT_RING_LIMITS.maxDeltaChroma,
          maxAfterDeltaE: GENERATIVE_DRIFT_RING_LIMITS.maxAfterDeltaE,
        });
        driftCrop = drift.pixels;
        cropForG07 = drift.pixels;
      }
      if (plan.focus) {
        alignedFullPixels = sourceData.slice();
        const { x: fx, y: fy, width: fw, height: fh } = plan.focus;
        const rowBytes = fw * 4;
        for (let row = 0; row < fh; row += 1) {
          const dstOff = ((fy + row) * width + fx) * 4;
          const srcOff = row * rowBytes;
          alignedFullPixels.set(cropForG07.subarray(srcOff, srcOff + rowBytes), dstOff);
        }
      } else {
        alignedFullPixels = cropForG07.slice();
      }
    } finally {
      alignedCrop.fill(0);
      driftCrop?.fill(0);
      transportedSource.fill(0);
    }

    const alignedRaster: Raster = { width, height, data: alignedFullPixels };
    let g07Source: Raster = pilotCase.source;
    let g07SubjectAlpha: Uint8Array = compositeMasks.subjectAlpha;
    if (isSurfaceGraphicAdd) {
      // For surface-graphic-add, the newly added graphic lives in `alignedRaster` rather than the bare
      // substrate `pilotCase.source`; seed G07's subject interior from the drift-matched graphic and
      // promote semi-opaque graphic ink (>= 180) to opaque subject core so G07's erodedSubject + B13
      // Neumann shadow boundary integrate the graphic and surrounding surface without clamping ink out.
      const seededData = sourceData.slice();
      const promotedSubject = new Uint8Array(compositeMasks.subjectAlpha.length);
      for (let i = 0; i < compositeMasks.subjectAlpha.length; i += 1) {
        const sAlpha = compositeMasks.subjectAlpha[i]!;
        if (sAlpha === 0 || !compositeMasks.permission[i]) continue;
        promotedSubject[i] = sAlpha >= 180 ? 255 : sAlpha;
        const p = i * 4;
        const wgt = sAlpha / 255;
        seededData[p] = Math.round(sourceData[p]! + wgt * (alignedFullPixels[p]! - sourceData[p]!));
        seededData[p + 1] = Math.round(sourceData[p + 1]! + wgt * (alignedFullPixels[p + 1]! - sourceData[p + 1]!));
        seededData[p + 2] = Math.round(sourceData[p + 2]! + wgt * (alignedFullPixels[p + 2]! - sourceData[p + 2]!));
      }
      g07Source = { width, height, data: seededData };
      g07SubjectAlpha = promotedSubject;
    }

    const fused = fuseCompositeGenerativeGrounding({
      source: g07Source,
      generated: alignedRaster,
      subjectAlpha: g07SubjectAlpha,
      floorAlpha: compositeMasks.floorAlpha,
      authorizedMask: compositeMasks.permission,
    });
    const finalRaster = fused.raster;
    const outsideMaskDelta = measureOutsideMatteMaxDelta(
      pilotCase.source,
      finalRaster,
      { x: 0, y: 0, width, height },
      compositeMasks.permission,
    );
    const outsideAuthorizedMaxDelta = Math.max(fused.diagnostics.outsideAuthorizedMaxDelta, outsideMaskDelta);
    const alphaDeltaMax = Math.max(fused.diagnostics.alphaMaxDelta, alphaMaxDelta(pilotCase.source, finalRaster));
    const pixelLockFailed = outsideAuthorizedMaxDelta > 0 || alphaDeltaMax > 0;
    const g07Matte: ResolvedMatte = {
      roi: { x: 0, y: 0, width, height },
      alpha: compositeMasks.permission,
      band: computeRing(compositeMasks.permission, width, height, DEFAULT_MATTE_BAND_PX),
      reliable: true,
    };
    const selection = pixelLockFailed
      ? null
      : evaluateGeneratedVsLocalDraft({
          taskKind: isSurfaceGraphicAdd ? 'add' : 'composite',
          before: pilotCase.source,
          local: localComparison,
          generated: finalRaster,
          matte: g07Matte,
          core: evalMask,
          landmarks: pilotCase.landmarks,
          floorMask: compositeMasks.floorAlpha,
          compositeInteriorHfNcc: fused.diagnostics.interiorHfNcc,
        });
    const rejectedReason = pixelLockFailed
      ? 'pixel-lock-violated'
      : selection && selection.winner !== 'paid'
        ? `selection-kept-local:${selection.reason}`
        : null;
    const selectionWinner: 'paid' | 'local' = rejectedReason === null ? 'paid' : 'local';
    const selectionReason: PilotSelectionReason = pixelLockFailed
      ? 'pixel-lock-violated'
      : selection?.reason ?? 'hard-check-failed';

    return {
      alignedOk: true,
      rejectedReason,
      rejectedReasonCode: null,
      rejectedDetail: rejectedReason,
      registration: registration.metrics,
      g07Grounded: true,
      g07Diagnostics: fused.diagnostics,
      selectionWinner,
      selectionReason,
      selectionImprovement: selection?.improvement ?? null,
      localTruthFreeScore: selection?.local.qualityScore ?? null,
      paidTruthFreeScore: selection?.paid.qualityScore ?? null,
      localMae,
      paidAlignedMae: truth ? rgbMae(alignedRaster, truth, evalMask) : null,
      paidB13Mae: truth ? rgbMae(finalRaster, truth, evalMask) : null,
      paidFinalMae: truth ? rgbMae(finalRaster, truth, evalMask) : null,
      outsideAuthorizedMaxDelta,
      alphaDeltaMax,
      hallucinationFlagged: selection?.paid.hallucinationFlagged ?? false,
      landmarksCorrupted: selection?.paid.landmarksCorrupted ?? 0,
      b13BoundarySamples: fused.diagnostics.b13BoundarySamples,
      b13DrivenSamples: fused.diagnostics.b13DrivenSamples,
      appliedGrainSigma: 0,
      finalRaster: rejectedReason === null ? finalRaster : pilotCase.incumbent,
    };
  }

  const alignedCrop: Uint8Array = registration.pixels;
  let alignedFullPixels: Uint8Array;
  let driftPixels: Uint8Array | null = null;
  try {
    const drift = correctGenerativeDrift(plan.cropSource, alignedCrop, plan.cropMaskRgba, plan.cropWidth, plan.cropHeight, {
      apply: true,
      ringOnly: true,
      maxDeltaL: GENERATIVE_DRIFT_RING_LIMITS.maxDeltaL,
      maxDeltaChroma: GENERATIVE_DRIFT_RING_LIMITS.maxDeltaChroma,
      maxAfterDeltaE: GENERATIVE_DRIFT_RING_LIMITS.maxAfterDeltaE,
    });
    driftPixels = drift.pixels;

    const pasted = pasteGeminiFullFrame(drift.pixels, plan.cropSource, plan.cropMaskRgba, plan.cropWidth, plan.cropHeight, 0);
    const restored = restoreGenerativeDetail(
      plan.cropSource,
      pasted,
      plan.cropMaskRgba,
      plan.cropWidth,
      plan.cropHeight,
      generativePreservationMode(prompt),
      { prompt },
    );
    const guarded = guardGenerativeDetail(plan.cropSource, restored.pixels, plan.cropWidth, plan.cropHeight, {
      prompt,
      mask: plan.cropMaskRgba,
    });
    const locked = compositeWithInwardMaskLock(
      plan.cropSource,
      guarded.pixels,
      plan.cropMaskRgba,
      plan.cropWidth,
      plan.cropHeight,
      GEMINI_PASTE_FEATHER_PIXELS,
    );
    const spill = detectBoundarySpillDiscontinuity(
      plan.cropSource,
      drift.pixels,
      plan.cropMaskRgba,
      plan.cropWidth,
      plan.cropHeight,
      locked.pixels,
      GEMINI_PASTE_FEATHER_PIXELS,
    );
    if (spill.rejected) {
      return {
        alignedOk: true,
        rejectedReason: 'boundary-spill-rejected',
        rejectedReasonCode: null,
        rejectedDetail: spill.message ?? 'Candidate spilled across the locked region boundary.',
        registration: registration.metrics,
        g07Grounded: false,
        g07Diagnostics: null,
        selectionWinner: 'local',
        selectionReason: 'boundary-spill-rejected',
        selectionImprovement: null,
        localTruthFreeScore: null,
        paidTruthFreeScore: null,
        localMae,
        paidAlignedMae: null,
        paidB13Mae: null,
        paidFinalMae: null,
        outsideAuthorizedMaxDelta: 0,
        alphaDeltaMax: 0,
        hallucinationFlagged: false,
        landmarksCorrupted: 0,
        b13BoundarySamples: 0,
        b13DrivenSamples: 0,
        appliedGrainSigma: 0,
        finalRaster: pilotCase.incumbent,
      };
    }

    alignedFullPixels = plan.focus
      ? pasteGeminiFocusWindow(locked.pixels, sourceData, fullMaskRgba, plan.focus, 0)
      : locked.pixels;
  } finally {
    alignedCrop.fill(0);
    driftPixels?.fill(0);
    transportedSource.fill(0);
  }

  const alignedRaster: Raster = { width, height, data: alignedFullPixels };
  const binaryAuthorized = Uint8Array.from(completedAlpha, value => (value > 0 ? 1 : 0));
  const useContourColour = pilotCase.taskKind === 'repair' || pilotCase.family === 'layer-paste-harmonize';
  const b13 = screenedPoissonBlend(
    alignedRaster,
    binaryAuthorized,
    undefined,
    useContourColour ? { kind: 'contour-colour' } : undefined,
  );

  // compositeWithInwardMaskLock already applies the single inward feather; applying a
  // second inward ramp here would re-blend damaged source pixels back onto thin masks.
  const grainComposited = compositeDetailTransferPatch({
    destination: pilotCase.source,
    roi: { x: 0, y: 0, width, height },
    alpha: completedAlpha,
    patch: b13.raster,
    detail: 'match-grain',
    inwardFeatherPx: 0,
    grainSeed: 20261201,
  });

  const finalRaster = grainComposited.raster;
  const fullFeather = inwardFeatherWeights(fullMaskRgba, width, height, GEMINI_PASTE_FEATHER_PIXELS);
  let pixelLockDelta = 0;
  try {
    pixelLockDelta = verifyCandidatePixelLock(sourceData, finalRaster.data, fullFeather);
  } catch (error: unknown) {
    pixelLockDelta = error && typeof error === 'object' && 'outsideMaxDelta' in error && typeof error.outsideMaxDelta === 'number'
      ? error.outsideMaxDelta
      : 255;
  }
  const outsideMaskDelta = measureOutsideMatteMaxDelta(
    pilotCase.source,
    finalRaster,
    { x: 0, y: 0, width, height },
    completedAlpha,
  );
  const outsideAuthorizedMaxDelta = Math.max(pixelLockDelta, outsideMaskDelta);
  const alphaDeltaMax = alphaMaxDelta(pilotCase.source, finalRaster);

  const pixelLockFailed = outsideAuthorizedMaxDelta > 0 || alphaDeltaMax > 0;
  const selectionAdjacent = computeRing(completedAlpha, width, height, 1);
  const selectionBand = computeRing(completedAlpha, width, height, DEFAULT_MATTE_BAND_PX)
    .map((coverage, index) => (selectionAdjacent[index] ? 0 : coverage));
  const selectionMatte: ResolvedMatte = {
    roi: { x: 0, y: 0, width, height },
    alpha: completedAlpha,
    band: selectionBand,
    reliable: true,
  };
  const selectionTaskKind = cleanPlateMode
    ? 'clean-plate'
    : pilotCase.taskKind;
  const selection = pixelLockFailed
    ? null
    : evaluateGeneratedVsLocalDraft({
        taskKind: selectionTaskKind,
        before: pilotCase.source,
        local: localComparison,
        generated: finalRaster,
        matte: selectionMatte,
        core: evalMask,
        landmarks: pilotCase.landmarks,
      });

  const hallucinationFlagged = selection?.paid.hallucinationFlagged ?? false;
  const landmarksCorrupted = selection?.paid.landmarksCorrupted ?? 0;
  const rejectedReason = pixelLockFailed
    ? 'pixel-lock-violated'
    : selection && selection.winner !== 'paid'
      ? (selection.reason === 'hallucination-flagged'
          ? 'hallucination-flagged'
          : selection.reason === 'landmark-corrupted'
            ? 'landmark-corrupted'
            : `selection-kept-local:${selection.reason}`)
      : null;
  const selectionWinner: 'paid' | 'local' = rejectedReason === null ? 'paid' : 'local';
  const selectionReason: PilotSelectionReason = pixelLockFailed
    ? 'pixel-lock-violated'
    : selection?.reason ?? 'hard-check-failed';

  return {
    alignedOk: true,
    rejectedReason,
    rejectedReasonCode: null,
    rejectedDetail: rejectedReason,
    registration: registration.metrics,
    g07Grounded: false,
    g07Diagnostics: null,
    selectionWinner,
    selectionReason,
    selectionImprovement: selection?.improvement ?? null,
    localTruthFreeScore: selection?.local.qualityScore ?? null,
    paidTruthFreeScore: selection?.paid.qualityScore ?? null,
    localMae,
    paidAlignedMae: truth ? rgbMae(alignedRaster, truth, evalMask) : null,
    paidB13Mae: truth ? rgbMae(b13.raster, truth, evalMask) : null,
    paidFinalMae: truth ? rgbMae(finalRaster, truth, evalMask) : null,
    outsideAuthorizedMaxDelta,
    alphaDeltaMax,
    hallucinationFlagged,
    landmarksCorrupted,
    b13BoundarySamples: b13.boundarySamples,
    b13DrivenSamples: b13.drivenSamples,
    appliedGrainSigma: grainComposited.appliedGrainSigma,
    finalRaster: rejectedReason === null ? finalRaster : localComparison,
  };
}
// ── 5. Development and Smoke Cases ─────────────────────────────────────────────

/** Deterministic offline carrier stub for dry-run verification: returns a mildly shifted crop that exercises alignment and B13. */
function dryRunCarrierCandidate(pilotCase: PilotCase, plan: PreparedCarrierPlan): Uint8Array {
  const targetFull = pilotCase.truth ?? pilotCase.incumbent;
  const cropTarget = plan.focus
    ? cropGeminiFocusWindow(targetFull.data, plan.focus)
    : targetFull.data.slice();
  const carrier = prepareGeminiFullFrame(cropTarget, plan.mapping);
  // Apply a mild +3 RGB linear-visible offset strictly inside the editable mask so B13 and drift run on real signal.
  const carrierMask = prepareGeminiFullFrameMask(plan.cropMaskRgba, plan.mapping);
  for (let i = 0; i < carrier.length; i += 4) {
    if (carrierMask[i]! > 127) {
      carrier[i] = Math.min(255, carrier[i]! + 3);
      carrier[i + 1] = Math.min(255, carrier[i + 1]! + 2);
      carrier[i + 2] = Math.max(0, carrier[i + 2]! - 2);
    }
  }
  return carrier;
}

/** Loads the 6 pilot cases from an insertionBlendTruthBank.py output directory via its explicit manifest. */
export async function loadInsertionBankPilotCases(
  bankDir: string,
  pathGuard: ReturnType<typeof createPathGuard>,
): Promise<PilotCase[]> {
  const manifestPath = await pathGuard.resolveDevPath(join(bankDir, 'manifest.json'));
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as {
    readonly width: number;
    readonly height: number;
    readonly assetWidth?: number;
    readonly assetHeight?: number;
    readonly cases: readonly {
      readonly id: string;
      readonly family: string;
      readonly split: string;
      readonly file: string;
      readonly sha256: string;
      readonly sourceSize: readonly [number, number];
      readonly parameters?: Readonly<{
        readonly corners?: readonly (readonly [number, number])[];
      }>;
      readonly layout: Readonly<Record<string, readonly [number, number]>>;
    }[];
  };
  const wanted = new Set<string>(PILOT_CASE_IDS.insertion);
  const loaded: PilotCase[] = [];
  const pixels = manifest.width * manifest.height;

  for (const row of manifest.cases) {
    if (!wanted.has(row.id) || row.split !== 'test') continue;
    const packetPath = await pathGuard.resolveDevPath(join(dirname(manifestPath), row.file));
    const packet = await readFile(packetPath);
    if (sha256Hex(packet) !== row.sha256) {
      throw new Error(`Insertion bank digest mismatch for ${row.id}.`);
    }
    const readSlice = (name: string, length: number): Uint8Array => {
      const span = row.layout[name];
      if (!span || span[1] !== length) throw new Error(`Missing ${name} in ${row.id}.`);
      return Uint8Array.from(packet.subarray(span[0], span[0] + span[1]));
    };
    const optionalMask = (name: string): Uint8Array => (
      Object.hasOwn(row.layout, name) ? readSlice(name, pixels) : new Uint8Array(pixels)
    );
    const source: Raster = { width: manifest.width, height: manifest.height, data: readSlice('source', pixels * 4) };
    const truth: Raster = { width: manifest.width, height: manifest.height, data: readSlice('truth', pixels * 4) };
    let asset: RgbaImage | undefined;
    if (Object.hasOwn(row.layout, 'asset') && manifest.assetWidth && manifest.assetHeight) {
      const assetLen = manifest.assetWidth * manifest.assetHeight * 4;
      if (row.layout.asset?.[1] === assetLen) {
        asset = {
          width: manifest.assetWidth,
          height: manifest.assetHeight,
          data: readSlice('asset', assetLen),
        };
      }
    }
    const rawCorners = row.parameters?.corners;
    const placementCorners: QuadCorners | undefined = rawCorners && rawCorners.length === 4
      ? [
          { x: rawCorners[0]![0], y: rawCorners[0]![1] },
          { x: rawCorners[1]![0], y: rawCorners[1]![1] },
          { x: rawCorners[2]![0], y: rawCorners[2]![1] },
          { x: rawCorners[3]![0], y: rawCorners[3]![1] },
        ]
      : undefined;
    const taskKind: PilotTaskKind = row.family === 'mark-replace'
      ? 'replace'
      : row.family === 'layer-paste-harmonize'
        ? 'repair'
        : 'add';
    loaded.push({
      id: row.id,
      bank: 'insertion',
      family: row.family,
      taskKind,
      isCleanSham: false,
      promptDetail: '',
      source,
      incumbent: { width: source.width, height: source.height, data: source.data.slice() },
      truth,
      authorized: readSlice('authorized', pixels),
      protectedMask: optionalMask('protected'),
      defectMask: readSlice('inside', pixels),
      subjectMask: Object.hasOwn(row.layout, 'subject') ? readSlice('subject', pixels) : undefined,
      floorMask: Object.hasOwn(row.layout, 'floor') ? readSlice('floor', pixels) : undefined,
      ...(asset ? { asset } : {}),
      ...(placementCorners ? { placementCorners } : {}),
      nativeSourceSize: row.sourceSize,
      landmarks: [],
    });
  }
  return loaded;
}

/** Loads the 6 pilot cases (5 damaged + 1 clean-sham) from a damageRepairTruthBank.py output directory. */
export async function loadDamageBankPilotCases(
  bankDir: string,
  pathGuard: ReturnType<typeof createPathGuard>,
): Promise<PilotCase[]> {
  const manifestPath = await pathGuard.resolveDevPath(join(bankDir, 'manifest.json'));
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as {
    readonly roiSize: readonly [number, number];
    readonly cases: readonly {
      readonly id: string;
      readonly family: string;
      readonly sha256: string;
      readonly components: readonly string[];
      readonly scene: Readonly<{ split: string; photo_size: readonly [number, number] }>;
    }[];
  };
  const [width, height] = manifest.roiSize;
  const pixels = width * height;
  const wanted = new Set<string>(PILOT_CASE_IDS.damageRepair);
  const loaded: PilotCase[] = [];

  for (const row of manifest.cases) {
    if (!wanted.has(row.id) || row.scene.split !== 'test') continue;
    const payloadPath = await pathGuard.resolveDevPath(join(dirname(manifestPath), `${row.id}.bin.z`));
    const expectedLength = pixels * (16 + row.components.length);
    const raw = inflateSync(await readFile(payloadPath), { maxOutputLength: expectedLength });
    if (raw.length !== expectedLength || sha256Hex(raw) !== row.sha256) {
      throw new Error(`Damage bank digest mismatch for ${row.id}.`);
    }
    const slice = (start: number, end: number): Uint8Array => Uint8Array.from(raw.subarray(pixels * start, pixels * end));
    const draft: Raster = { width, height, data: slice(8, 12) };
    const truth: Raster = { width, height, data: slice(4, 8) };
    loaded.push({
      id: row.id,
      bank: 'damage-repair',
      family: row.family,
      taskKind: 'repair',
      isCleanSham: row.family === 'clean-sham',
      promptDetail: `Repair ${row.family.replaceAll('-', ' ')} inside the mask.`,
      source: draft,
      incumbent: { width, height, data: draft.data.slice() },
      truth,
      authorized: slice(13, 14),
      protectedMask: slice(14, 15),
      defectMask: slice(15, 16),
      nativeSourceSize: row.scene.photo_size,
      landmarks: [],
    });
  }
  return loaded;
}

/** Loads the 8 red-artwork pilot cases from a cohortMaskBatch.py manifest directory (never lists photo folders). */
export async function loadRedArtworkPilotCases(
  bankDir: string,
  pathGuard: ReturnType<typeof createPathGuard>,
): Promise<PilotCase[]> {
  const manifestPath = await pathGuard.resolveDevPath(join(bankDir, 'manifest.json'));
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as readonly {
    readonly artwork?: string;
    readonly width?: number;
    readonly height?: number;
    readonly case?: Readonly<{ id: string }>;
  }[];
  const wanted = new Set<string>(PILOT_CASE_IDS.redArtwork);
  const loaded: PilotCase[] = [];

  for (const row of manifest) {
    const id = row.case?.id;
    if (!id || !wanted.has(id)) continue;
    const caseDir = join(dirname(manifestPath), 'cases', id);
    const sourcePath = await pathGuard.resolveDevPath(join(caseDir, 'source.png'));
    const maskPath = await pathGuard.resolveDevPath(join(caseDir, 'cohort-mask.png'));
    const sourceDecoded = await decodePngPixels(await readFile(sourcePath));
    const maskDecoded = await decodePngPixels(await readFile(maskPath));
    const pixels = sourceDecoded.width * sourceDecoded.height;
    const authorized = new Uint8Array(pixels);
    const protectedMask = new Uint8Array(pixels);
    const defectMask = new Uint8Array(pixels);
    // cohortMaskBatch packs ink=R, shadow=G, matte=B, unprotected=A.
    for (let i = 0; i < pixels; i += 1) {
      const p = i * 4;
      const unprotected = maskDecoded.data[p + 3]! > 0;
      const support = maskDecoded.data[p]! > 0 || maskDecoded.data[p + 1]! > 0;
      protectedMask[i] = unprotected ? 0 : 255;
      if (unprotected && support) {
        authorized[i] = 255;
        defectMask[i] = 255;
      }
    }
    const source: Raster = { width: sourceDecoded.width, height: sourceDecoded.height, data: sourceDecoded.data };
    loaded.push({
      id,
      bank: 'red-artwork',
      family: row.artwork ?? 'red-artwork',
      taskKind: 'remove',
      isCleanSham: false,
      promptDetail: 'Continue the factory finish across seams and recover underlying printed lettering.',
      source,
      incumbent: { width: source.width, height: source.height, data: source.data.slice() },
      truth: null,
      authorized,
      protectedMask,
      defectMask,
      nativeSourceSize: [source.width, source.height],
      landmarks: [],
    });
  }
  return loaded;
}

/** Deterministic offline smoke cases exercising all 4 task templates, protected neighbours, and a clean-sham control. */
export function buildOfflineSmokeCases(): PilotCase[] {
  const width = 256;
  const height = 256;
  const makeBase = (seed: number): Uint8Array => {
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const p = (y * width + x) * 4;
        const seam = Math.abs(x - 128) <= 1 ? -35 : 0;
        const grain = ((x * 37 + y * 91 + seed * 17) % 7) - 3;
        data[p] = Math.max(20, Math.min(240, 140 + Math.round(y * 0.12) + seam + grain));
        data[p + 1] = Math.max(20, Math.min(240, 144 + Math.round(y * 0.1) + seam + grain));
        data[p + 2] = Math.max(20, Math.min(240, 150 + Math.round(x * 0.08) + seam + grain));
        data[p + 3] = 255;
      }
    }
    return data;
  };

  const makeCase = (
    id: string,
    taskKind: PilotTaskKind,
    isCleanSham: boolean,
    seed: number,
  ): PilotCase => {
    const truthData = makeBase(seed);
    const sourceData = truthData.slice();
    const authorized = new Uint8Array(width * height);
    const protectedMask = new Uint8Array(width * height);
    const defectMask = new Uint8Array(width * height);

    for (let y = 96; y < 160; y += 1) {
      for (let x = 96; x < 160; x += 1) {
        const idx = y * width + x;
        const isProtectedRivet = (x - 156) * (x - 156) + (y - 128) * (y - 128) <= 25;
        if (isProtectedRivet) {
          protectedMask[idx] = 255;
          const p = idx * 4;
          truthData[p] = 220;
          truthData[p + 1] = 35;
          truthData[p + 2] = 30;
          sourceData[p] = 220;
          sourceData[p + 1] = 35;
          sourceData[p + 2] = 30;
          continue;
        }
        authorized[idx] = 255;
        if (!isCleanSham && x >= 104 && x < 148 && y >= 108 && y < 148) {
          defectMask[idx] = 255;
          const p = idx * 4;
          sourceData[p] = 215;
          sourceData[p + 1] = 42;
          sourceData[p + 2] = 38;
        }
      }
    }
    const source: Raster = { width, height, data: sourceData };
    return {
      id,
      bank: 'smoke',
      family: isCleanSham ? 'clean-sham' : `smoke-${taskKind}`,
      taskKind,
      isCleanSham,
      promptDetail: taskKind === 'add' || taskKind === 'replace' ? 'a brushed brass nameplate' : '',
      source,
      incumbent: { width, height, data: sourceData.slice() },
      truth: { width, height, data: truthData },
      authorized,
      protectedMask,
      defectMask,
      nativeSourceSize: [4000, 3000],
      landmarks: [],
    };
  };

  return [
    makeCase('smoke-remove-0', 'remove', false, 1),
    makeCase('smoke-replace-0', 'replace', false, 2),
    makeCase('smoke-add-0', 'add', false, 3),
    makeCase('smoke-repair-0', 'repair', false, 4),
    makeCase('smoke-clean-sham-0', 'repair', true, 5),
  ];
}

// ── 6. Provider Requests and Local Alternatives ────────────────────────────────
function shouldEscalateCase(pilotCase: PilotCase): boolean {
  if (pilotCase.isCleanSham) return false;
  return pilotCase.defectMask.some(Boolean);
}

export async function invokeSingleCallViaAiKeys(
  provider: PilotProvider,
  payload: SingleCallPayload,
): Promise<SingleCallReply> {
  const scriptPath = fileURLToPath(import.meta.url);
  const spec = buildAiKeysCommand(provider, scriptPath);
  const env = sanitizedOrchestratorEnv(process.env);
  const child = execFile(spec.executable, [...spec.args], { env, timeout: 110_000, maxBuffer: 48 * 1024 * 1024 });
  // A wrapper that ends at once closes its input; its exit code says what happened.
  child.child.stdin?.on('error', () => undefined);
  child.child.stdin?.end(JSON.stringify(payload));
  const { stdout } = await child;
  const parsed = JSON.parse(stdout.trim()) as SingleCallReply;
  if (!isRecord(parsed) || typeof parsed.ok !== 'boolean' || typeof parsed.chargedMicros !== 'number') {
    throw new Error('Single-call ai-keys worker returned an invalid envelope.');
  }
  return parsed;
}

/** Runs strictly inside the ai-keys wrapped child process; reads only the injected env key and never prints it. */
async function runInternalSingleCall(): Promise<void> {
  if (process.env[AI_KEYS_WRAPPED_ENV] !== '1') {
    throw new Error('Internal single-call mode must be launched through the ai-keys pilot wrapper.');
  }
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const payload = JSON.parse(Buffer.concat(chunks).toString('utf8')) as SingleCallPayload;
  const reply = await executeSingleProviderRequest(payload);
  process.stdout.write(`${JSON.stringify(reply)}\n`);
}

export function buildGeminiInteractionsRequestBody(payload: SingleCallPayload): string {
  const patchKind = payload.patchKind ?? detectPaidPatchKind(payload.prompt);
  const thinkingLevel = geminiThinkingLevelForPatchKind(patchKind, true);
  if (payload.hardMask) {
    // The engine's own tagged body (geminiHardMaskRequestBody), so the batch translator reaches its hard-mask branch.
    // Both pictures are PNGs of the carrier's own size, at most one megapixel, priced as the 1K image.
    const sized = [payload.sourcePngBase64, payload.maskPngBase64].every(data => {
      const geometry = readGeminiPngGeometry(Buffer.from(data.slice(0, 64), 'base64'));
      return geometry?.width === payload.carrierWidth && geometry.height === payload.carrierHeight;
    });
    if (payload.model !== GEMINI_NANO_BANANA_3_MODEL || payload.samePhotoReference !== undefined || !sized
      || payload.imageSize !== '1K' || geminiHardMaskImageSize(payload.carrierWidth, payload.carrierHeight) !== '1K') {
      throw new Error('Gemini hard-mask payload is not admitted.');
    }
    return geminiHardMaskRequestBody({ model: payload.model, width: payload.carrierWidth, height: payload.carrierHeight,
      basePngBase64: payload.sourcePngBase64, maskPngBase64: payload.maskPngBase64, prompt: payload.prompt, patchKind,
      thinkingLevel, imageSize: payload.imageSize });
  }
  let context: { type: string; text?: string; mime_type?: string; data?: string }[] | undefined;
  if (payload.samePhotoReference !== undefined) {
    const ref = payload.samePhotoReference;
    const hex = /^[a-f0-9]{64}$/;
    if (
      !Number.isSafeInteger(ref.width) || !Number.isSafeInteger(ref.height)
      || ref.width < 1 || ref.height < 1
      || ref.width > GEMINI_SAME_PHOTO_REFERENCE_LIMITS.maxEdge
      || ref.height > GEMINI_SAME_PHOTO_REFERENCE_LIMITS.maxEdge
      || ref.width * ref.height > GEMINI_SAME_PHOTO_REFERENCE_LIMITS.maxPixels
      || !hex.test(ref.sourcePixelSha256) || !hex.test(ref.pixelSha256)
      || typeof ref.pngBase64 !== 'string' || ref.pngBase64.length === 0
    ) {
      throw new Error('Gemini same-photo reference payload is not admitted.');
    }
    context = [
      { type: 'text', text: GEMINI_SAME_PHOTO_REFERENCE_LABEL },
      { type: 'image', mime_type: 'image/png', data: ref.pngBase64 },
    ];
  }
  return JSON.stringify({
    model: payload.model,
    input: geminiEditInput({
      width: payload.carrierWidth,
      height: payload.carrierHeight,
      focused: true,
      sourcePngBase64: payload.sourcePngBase64,
      maskPngBase64: payload.maskPngBase64,
      ...(context ? { context } : {}),
      prompt: payload.prompt,
      patchKind,
      regionalDefault: true,
    }),
    store: false,
    tools: [],
    generation_config: {
      ...(payload.model === GEMINI_NANO_BANANA_3_MODEL ? {} : { max_output_tokens: GEMINI_REGIONAL_LOW_MAX_OUTPUT_TOKENS }),
      thinking_level: thinkingLevel,
      tool_choice: 'none',
    },
    response_format: {
      type: 'image',
      mime_type: 'image/jpeg',
      aspect_ratio: payload.ratio,
      image_size: payload.imageSize,
    },
  });
}

function extractReportedUsageNumbers(rawUsage: unknown): Readonly<Record<string, number>> | null {
  if (!isRecord(rawUsage)) return null;
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(rawUsage)) {
    if (typeof value === 'number' && Number.isFinite(value)) {
      out[key] = value;
    }
  }
  return Object.keys(out).length > 0 ? Object.freeze(out) : null;
}

function geminiPilotPayloadContainsImage(parsed: unknown): boolean {
  if (!isRecord(parsed)) return false;
  if (Array.isArray(parsed.steps)) {
    for (const step of parsed.steps) {
      if (!isRecord(step) || !Array.isArray(step.content)) continue;
      for (const item of step.content) {
        if (isRecord(item) && item.type === 'image') return true;
      }
    }
  }
  if (Array.isArray(parsed.outputs)) {
    for (const item of parsed.outputs) {
      if (isRecord(item) && item.type === 'image') return true;
    }
  }
  return false;
}

export function parseGeminiPilotResponse(payload: SingleCallPayload, parsed: unknown): SingleCallReply {
  const usage = isRecord(parsed) ? parsed.usage : undefined;
  const reportedUsage = extractReportedUsageNumbers(usage);
  const modelMatches = !isRecord(parsed) || parsed.model === undefined || parsed.model === payload.model;
  const actual = modelMatches ? geminiImageActualCost(payload.model, usage, payload.imageSize) : null;
  const hasAnyImage = geminiPilotPayloadContainsImage(parsed);
  const noImageActual = !hasAnyImage && modelMatches && actual === null
    ? geminiNoImageActualCost(payload.model, usage)
    : null;
  const patchKind = payload.patchKind ?? detectPaidPatchKind(payload.prompt);
  const thinkingLevel = geminiThinkingLevelForPatchKind(patchKind, true);
  const extraLabels = payload.samePhotoReference ? [GEMINI_SAME_PHOTO_REFERENCE_LABEL] : [];
  const quote = geminiRegionalLowCostBound(
    payload.model,
    payload.carrierWidth,
    payload.carrierHeight,
    geminiRegionalPromptBytes(payload.carrierWidth, payload.carrierHeight, payload.prompt, extraLabels),
    thinkingLevel,
    payload.samePhotoReference ? 1 : 0,
  ) ?? 150_000;
  const imageChargedMicros = actual ? actual.chargedMicros : quote;
  const imageCostStatus = actual ? 'actual' : 'upper-bound';
  const noImageSettled = actual ?? noImageActual;
  const noImageChargedMicros = noImageSettled ? noImageSettled.chargedMicros : quote;
  const noImageCostStatus = noImageSettled ? 'actual' : 'upper-bound';
  if (!isRecord(parsed) || !Array.isArray(parsed.steps)) {
    const envelope = summarizeGeminiResponseEnvelope(parsed, payload.model);
    const promptFeedback = isRecord(parsed) && isRecord(parsed.promptFeedback) ? parsed.promptFeedback : null;
    const blockReason = promptFeedback && typeof promptFeedback.blockReason === 'string'
      ? promptFeedback.blockReason
      : isRecord(parsed) && typeof parsed.block_reason === 'string'
        ? parsed.block_reason
        : null;
    if (blockReason) {
      return {
        ok: false,
        chargedMicros: noImageChargedMicros,
        costStatus: noImageCostStatus,
        reportedUsage,
        errorReason: `gemini-safety-blocked:${blockReason.slice(0, 60)}`,
        errorClass: 'content-policy',
        ...envelope,
      };
    }
    return {
      ok: false,
      chargedMicros: noImageChargedMicros,
      costStatus: noImageCostStatus,
      reportedUsage,
      errorReason: 'gemini-invalid-envelope',
      errorClass: 'invalid-envelope',
      ...envelope,
    };
  }
  for (const step of parsed.steps) {
    if (!isRecord(step) || step.type !== 'model_output' || !Array.isArray(step.content)) continue;
    for (const item of step.content) {
      if (
        isRecord(item)
        && item.type === 'image'
        && (item.mime_type === 'image/jpeg' || item.mime_type === 'image/png')
        && typeof item.data === 'string'
      ) {
        return {
          ok: true,
          mimeType: item.mime_type,
          imageBase64: item.data,
          chargedMicros: imageChargedMicros,
          costStatus: imageCostStatus,
          reportedUsage,
        };
      }
    }
  }
  return {
    ok: false,
    chargedMicros: noImageChargedMicros,
    costStatus: noImageCostStatus,
    reportedUsage,
    errorReason: 'gemini-missing-image',
    errorClass: 'missing-image',
    ...summarizeGeminiResponseEnvelope(parsed, payload.model),
  };
}

function isQuotaExhaustionBody(parsed: unknown, rawText: string): boolean {
  if (/resource_exhausted|insufficient_quota|quota_exceeded|billing/iu.test(rawText)) return true;
  if (isRecord(parsed) && isRecord(parsed.error)) {
    const status = typeof parsed.error.status === 'string' ? parsed.error.status : '';
    const code = typeof parsed.error.code === 'string' ? parsed.error.code : '';
    if (/resource_exhausted|insufficient_quota|quota/iu.test(`${status} ${code}`)) return true;
  }
  return false;
}

async function executeSingleProviderRequest(payload: SingleCallPayload): Promise<SingleCallReply> {
  if (payload.provider === 'gemini') {
    const key = (process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY ?? '').trim();
    if (!key) {
      return { ok: false, chargedMicros: 0, costStatus: 'no-charge-reported', reportedUsage: null, fatalBillingOrAuth: true, errorReason: 'missing-gemini-key', errorClass: 'auth' };
    }
    const body = buildGeminiInteractionsRequestBody(payload);
    await sayRequestLeaves();
    const response = await fetch(GEMINI_INTERACTIONS_URL, {
      method: 'POST',
      headers: {
        'x-goog-api-key': key,
        'Content-Type': 'application/json',
        'Api-Revision': GEMINI_API_REVISION,
      },
      redirect: 'error',
      signal: AbortSignal.timeout(90_000),
      body,
    });
    const text = await response.text();
    let parsed: unknown = null;
    try { parsed = JSON.parse(text) as unknown; } catch { parsed = null; }
    if (!response.ok) {
      const quotaExhausted = response.status === 429 && isQuotaExhaustionBody(parsed, text);
      const fatal = response.status === 401 || response.status === 402 || response.status === 403 || quotaExhausted;
      const errorReason = quotaExhausted ? 'gemini-http-429-quota' : `gemini-http-${String(response.status)}`;
      const rawErrorCode = isRecord(parsed) && isRecord(parsed.error) && typeof parsed.error.code === 'string'
        ? parsed.error.code.trim()
        : '';
      const upstreamErrorCode = /^[a-z0-9_.-]{1,64}$/iu.test(rawErrorCode) ? rawErrorCode : undefined;
      const { errorClass } = classifyProviderFailure(
        upstreamErrorCode ? `${errorReason}:${upstreamErrorCode}` : errorReason,
        fatal,
      );
      return {
        ok: false,
        chargedMicros: 0,
        costStatus: 'no-charge-reported',
        reportedUsage: null,
        fatalBillingOrAuth: fatal,
        errorReason,
        errorClass,
        ...(upstreamErrorCode ? { upstreamErrorCode } : {}),
      };
    }
    return parseGeminiPilotResponse(payload, parsed);
  }

  const key = (process.env.OPENAI_API_KEY ?? '').trim();
  if (!key) {
    return { ok: false, chargedMicros: 0, costStatus: 'no-charge-reported', reportedUsage: null, fatalBillingOrAuth: true, errorReason: 'missing-openai-key', errorClass: 'auth' };
  }
  const form = new FormData();
  form.set('model', payload.model);
  form.set('prompt', payload.prompt);
  form.set('n', '1');
  form.set('output_format', 'png');
  form.set('size', `${payload.carrierWidth}x${payload.carrierHeight}`);
  form.set('quality', payload.quality);
  const srcBytes = Buffer.from(payload.sourcePngBase64, 'base64');
  const mskBytes = Buffer.from(payload.maskPngBase64, 'base64');
  form.append('image[]', new Blob([srcBytes], { type: 'image/png' }), 'source.png');
  form.set('mask', new Blob([mskBytes], { type: 'image/png' }), 'mask.png');
  const response = await fetch(OPENAI_IMAGE_EDITS_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}` },
    redirect: 'error',
    signal: AbortSignal.timeout(90_000),
    body: form,
  });
  const text = await response.text();
  let parsed: unknown = null;
  try { parsed = JSON.parse(text) as unknown; } catch { parsed = null; }
  if (!response.ok) {
    const quotaExhausted = response.status === 429 && isQuotaExhaustionBody(parsed, text);
    const fatal = response.status === 401 || response.status === 402 || response.status === 403 || quotaExhausted;
    const errorReason = quotaExhausted ? 'openai-http-429-quota' : `openai-http-${String(response.status)}`;
    const { errorClass } = classifyProviderFailure(errorReason, fatal);
    return {
      ok: false,
      chargedMicros: 0,
      costStatus: 'no-charge-reported',
      reportedUsage: null,
      fatalBillingOrAuth: fatal,
      errorReason,
      errorClass,
    };
  }
  const rawUsage = isRecord(parsed) ? parsed.usage : undefined;
  const reportedUsage = extractReportedUsageNumbers(rawUsage);
  const usage = openAIImageUsage(rawUsage, { width: payload.carrierWidth, height: payload.carrierHeight, count: 1, partialImages: 0, model: payload.model });
  const actual = usage ? openAIImageActualCost(payload.model, usage) : null;
  const chargedMicros = actual ?? 120_000;
  const costStatus = actual !== null ? 'actual' : 'upper-bound';
  if (isRecord(parsed) && Array.isArray(parsed.data) && isRecord(parsed.data[0]) && typeof parsed.data[0].b64_json === 'string') {
    return { ok: true, mimeType: 'image/png', imageBase64: parsed.data[0].b64_json, chargedMicros, costStatus, reportedUsage };
  }
  return { ok: false, chargedMicros, costStatus, reportedUsage, errorReason: 'openai-missing-image', errorClass: 'missing-image' };
}

function projectExplicitAssetLocally(
  cleanPlate: Raster,
  asset: RgbaImage,
  corners: QuadCorners,
  permission: Uint8Array,
): Raster | null {
  const { width, height } = cleanPlate;
  const ring = computeRing(permission, width, height, 12);
  const crop: RgbCrop = { width, height, roi: { x: 0, y: 0, width, height }, data: cleanPlate.data };
  const projected = projectReplacementMarkOntoCleanPlate({
    cleanPlate: crop,
    asset,
    corners,
    allowed: permission,
    ring,
    finish: 'decal',
    gamma: 0.75,
    shadeRange: [0.55, 1.35],
  });
  if (!projected) return null;
  const clamped = clampCropToMatte(
    crop,
    { width, height, roi: { x: 0, y: 0, width, height }, data: projected.image.data },
    permission,
    { preserveAlpha: true, linearBlend: true },
  );
  return { width, height, data: clamped.data };
}

function buildLocalCleanPlateForMarkReplace(
  source: Raster,
  oldMarkMask: Uint8Array,
  permission: Uint8Array,
): Raster {
  const { width, height } = source;
  const oldRing = computeRing(oldMarkMask, width, height, 8);
  const crop: RgbCrop = { width, height, roi: { x: 0, y: 0, width, height }, data: source.data };
  const filled = fillMatchRing(crop, oldMarkMask, oldRing);
  const clamped = clampCropToMatte(crop, filled, permission, { preserveAlpha: true, linearBlend: true });
  return { width, height, data: clamped.data };
}

// ── 7. Pilot Orchestration and CLI ─────────────────────────────────────────────
export interface PilotCaseReceipt {
  readonly id: string;
  readonly bank: PilotBankName;
  readonly family: string;
  readonly taskKind: PilotTaskKind;
  readonly isCleanSham: boolean;
  readonly status: 'skipped-clean' | 'skipped-local' | 'dry-run-ok' | 'live-ok' | 'guard-rejected' | 'refused-budget-or-stop' | 'provider-failed';
  readonly failureReason: string | null;
  readonly errorClass?: PilotProviderErrorClass | null;
  readonly retriesAttempted?: number;
  readonly attemptErrorClasses?: readonly PilotProviderErrorClass[];
  readonly prompt: string;
  readonly callsMade: number;
  readonly quotedMicros: number;
  readonly settledMicros: number;
  readonly cropRect: PixelRect | null;
  readonly carrierSize: readonly [number, number] | null;
  readonly returnedSize: readonly [number, number] | null;
  readonly rawResponseFile: string | null;
  readonly rawResponseSha256: string | null;
  readonly metrics: Omit<CoreFlowReturnMetrics, 'finalRaster'> | null;
  readonly outputSha256: string;
}

export interface PilotRunReceipt {
  readonly mode: 'dry-run' | 'live';
  readonly provider: PilotProvider;
  readonly model: string;
  readonly spend: SpendLedgerSnapshot;
  readonly pathGuard: PathGuardCounters;
  readonly executionCounters: Readonly<{
    totalCases: number;
    escalatedCases: number;
    cleanShamSkipped: number;
    localPreferredSkipped: number;
    g06LocalProjected: number;
    footprintCompleted: number;
    registrationChecked: number;
    registrationReRegistered: number;
    registrationRejected: number;
    subjectAnchoredRegistrations: number;
    g07Grounded: number;
    rawResponsesSaved: number;
    b13Blended: number;
    hallucinationChecked: number;
    pixelLockVerified: number;
    selectionChecked: number;
    selectionKeptPaid: number;
    selectionKeptLocal: number;
    providerRetries: number;
    isolatedCaseFailures: number;
    spendLedgerFlushed: number;
  }>;
  readonly spendLedgerEntries: readonly PilotSpendLedgerEntry[];
  readonly cases: readonly PilotCaseReceipt[];
}

export interface PilotRunHooks {
  readonly invokeProvider?: (provider: PilotProvider, payload: SingleCallPayload) => Promise<SingleCallReply>;
  readonly onLedgerEntry?: (entry: PilotSpendLedgerEntry) => void | Promise<void>;
  readonly retryBackoffMs?: number;
  readonly sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number): Promise<void> => new Promise(resolveDelay => {
  setTimeout(resolveDelay, ms);
});

export async function runPilot(
  options: PilotCliOptions,
  injectedCases?: readonly PilotCase[],
  hooks?: PilotRunHooks,
): Promise<PilotRunReceipt> {
  const pathGuard = createPathGuard();
  const ledger = new PilotSpendLedger(options.spendCapMicros);

  const cases: PilotCase[] = injectedCases ? [...injectedCases] : [];
  if (!injectedCases) {
    if (options.smokeOffline) {
      cases.push(...buildOfflineSmokeCases());
    } else {
      if (options.redBankDir) cases.push(...await loadRedArtworkPilotCases(options.redBankDir, pathGuard));
      if (options.insertionBankDir) cases.push(...await loadInsertionBankPilotCases(options.insertionBankDir, pathGuard));
      if (options.damageBankDir) cases.push(...await loadDamageBankPilotCases(options.damageBankDir, pathGuard));
    }
  }
  const activeCases = options.maxCases !== null ? cases.slice(0, options.maxCases) : cases;
  if (activeCases.length === 0) {
    throw new Error('No pilot cases matched the registered 20-case cohort in the provided bank directories.');
  }

  let outDirResolved: string | null = null;
  let ledgerPath: string | null = null;
  if (options.outDir) {
    outDirResolved = await pathGuard.resolveDevPath(options.outDir, true);
    await mkdir(outDirResolved, { recursive: false });
    ledgerPath = join(outDirResolved, SPEND_LEDGER_FILENAME);
  }

  const counters = {
    totalCases: activeCases.length,
    escalatedCases: 0,
    cleanShamSkipped: 0,
    localPreferredSkipped: 0,
    g06LocalProjected: 0,
    footprintCompleted: 0,
    registrationChecked: 0,
    registrationReRegistered: 0,
    registrationRejected: 0,
    subjectAnchoredRegistrations: 0,
    g07Grounded: 0,
    rawResponsesSaved: 0,
    b13Blended: 0,
    hallucinationChecked: 0,
    pixelLockVerified: 0,
    selectionChecked: 0,
    selectionKeptPaid: 0,
    selectionKeptLocal: 0,
    providerRetries: 0,
    isolatedCaseFailures: 0,
    spendLedgerFlushed: 0,
  };
  const receipts: PilotCaseReceipt[] = [];
  const spendLedgerEntries: PilotSpendLedgerEntry[] = [];
  const mode: 'dry-run' | 'live' = options.mode === 'live' ? 'live' : 'dry-run';
  const retryBackoffMs = Math.max(0, hooks?.retryBackoffMs ?? DEFAULT_PROVIDER_RETRY_BACKOFF_MS);
  const sleepFn = hooks?.sleep ?? defaultSleep;

  const spendRun = spendRunKey(outDirResolved ?? `eval-pilot:${String(process.pid)}:${String(Date.now())}`);
  const emitLedgerEntry = async (entry: Omit<PilotSpendLedgerEntry, 'timestamp' | 'mode' | 'provider' | 'model' | 'cumulativeSettledMicros' | 'openReservedMicros' | 'spendCapMicros'>): Promise<void> => {
    const snap = ledger.snapshot();
    const fullEntry: PilotSpendLedgerEntry = Object.freeze({
      timestamp: new Date().toISOString(),
      mode,
      provider: options.provider,
      model: options.model,
      ...entry,
      cumulativeSettledMicros: snap.settledMicros,
      openReservedMicros: snap.openReservedMicros,
      spendCapMicros: snap.spendCapMicros,
    });
    spendLedgerEntries.push(fullEntry);
    if (ledgerPath) {
      await appendSpendLedgerEntry(ledgerPath, fullEntry);
    } else if (mode === 'live' && !hooks?.onLedgerEntry) {
      process.stderr.write(`${JSON.stringify(fullEntry)}\n`);
    }
    // A real call (no injected provider) is also counted, not capped, in the shared record.
    if (mode === 'live' && !hooks?.invokeProvider && fullEntry.event !== 'case-outcome') {
      await recordSpend(machineSpendLogPath(), { event: fullEntry.event === 'call-reserved' ? 'reserved' : 'settled', tool: 'eval-pilot', run: spendRun,
        call: spendCallKey('eval-pilot', spendRun, String(fullEntry.reservationId)), micros: fullEntry.settledMicros ?? fullEntry.reservedMicros,
        reservedMicros: fullEntry.reservedMicros, model: fullEntry.model, at: fullEntry.timestamp });
    }
    counters.spendLedgerFlushed += 1;
    await hooks?.onLedgerEntry?.(fullEntry);
  };

  const buildRunReceipt = (): PilotRunReceipt => Object.freeze({
    mode,
    provider: options.provider,
    model: options.model,
    spend: ledger.snapshot(),
    pathGuard: { ...pathGuard.counters },
    executionCounters: Object.freeze({ ...counters }),
    spendLedgerEntries: Object.freeze([...spendLedgerEntries]),
    cases: Object.freeze([...receipts]),
  });

  const flushRunReceipt = async (): Promise<PilotRunReceipt> => {
    const receipt = buildRunReceipt();
    if (outDirResolved) {
      await writeFile(join(outDirResolved, PILOT_RECEIPT_FILENAME), `${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
    }
    return receipt;
  };

  const invokeProvider = hooks?.invokeProvider ?? invokeSingleCallViaAiKeys;

  try {
    for (const pilotCase of activeCases) {
      const permission = Uint8Array.from(pilotCase.authorized, (value, index) => (
        value > 0 && !pilotCase.protectedMask[index] ? 255 : 0
      ));
      const explicitAsset = hasExplicitSurfaceAsset(pilotCase);
      const isG06SurfaceGraphicAdd = explicitAsset && pilotCase.family === 'surface-graphic-add';
      const missingAssetPlacement = pilotCase.asset !== undefined && !explicitAsset
        && (pilotCase.family === 'surface-graphic-add' || pilotCase.family === 'mark-replace');
      const isG06MarkReplace = explicitAsset && pilotCase.family === 'mark-replace';
      const useG07Composite = !isG06SurfaceGraphicAdd && !isG06MarkReplace && isG07CompositeFamily(pilotCase);
      const isCutoutComposite = useG07Composite && pilotCase.family === 'cutout-composite-blend';
      if (!shouldEscalateCase(pilotCase)) {
        counters.cleanShamSkipped += 1;
        receipts.push({
          id: pilotCase.id,
          bank: pilotCase.bank,
          family: pilotCase.family,
          taskKind: pilotCase.taskKind,
          isCleanSham: pilotCase.isCleanSham,
          status: 'skipped-clean',
          failureReason: null,
          errorClass: null,
          retriesAttempted: 0,
          prompt: '',
          callsMade: 0,
          quotedMicros: 0,
          settledMicros: 0,
          cropRect: null,
          carrierSize: null,
          returnedSize: null,
          rawResponseFile: null,
          rawResponseSha256: null,
          metrics: null,
          outputSha256: sha256Hex(pilotCase.incumbent.data),
        });
        await flushRunReceipt();
        continue;
      }

      if (shouldKeepCaseLocal(pilotCase)) {
        counters.localPreferredSkipped += 1;
        receipts.push({
          id: pilotCase.id,
          bank: pilotCase.bank,
          family: pilotCase.family,
          taskKind: pilotCase.taskKind,
          isCleanSham: pilotCase.isCleanSham,
          status: 'skipped-local',
          failureReason: 'local-preferred-family',
          errorClass: null,
          retriesAttempted: 0,
          prompt: '',
          callsMade: 0,
          quotedMicros: 0,
          settledMicros: 0,
          cropRect: null,
          carrierSize: null,
          returnedSize: null,
          rawResponseFile: null,
          rawResponseSha256: null,
          metrics: null,
          outputSha256: sha256Hex(pilotCase.incumbent.data),
        });
        await flushRunReceipt();
        continue;
      }

      // Surface-graphic-add with an explicit RGBA asset and planar corners has no hidden substrate to synthesise:
      // project deterministically on device at $0 rather than asking an image model to invent content.
      if (isG06SurfaceGraphicAdd || missingAssetPlacement) {
        const localProjected = isG06SurfaceGraphicAdd ? projectExplicitAssetLocally(
          pilotCase.source,
          pilotCase.asset,
          pilotCase.placementCorners,
          permission,
        ) : null;
        const outRaster = localProjected ?? pilotCase.incumbent;
        counters.localPreferredSkipped += 1;
        if (localProjected) counters.g06LocalProjected += 1;
        receipts.push({
          id: pilotCase.id,
          bank: pilotCase.bank,
          family: pilotCase.family,
          taskKind: pilotCase.taskKind,
          isCleanSham: pilotCase.isCleanSham,
          status: 'skipped-local',
          failureReason: missingAssetPlacement ? 'g06-missing-asset-placement' : 'g06-local-surface-graphic-add',
          errorClass: null,
          retriesAttempted: 0,
          prompt: '',
          callsMade: 0,
          quotedMicros: 0,
          settledMicros: 0,
          cropRect: null,
          carrierSize: null,
          returnedSize: null,
          rawResponseFile: null,
          rawResponseSha256: null,
          metrics: null,
          outputSha256: sha256Hex(outRaster.data),
        });
        await flushRunReceipt();
        continue;
      }

      // G06 Sandwich Mode A for mark-replace with an explicit replacement asset:
      // recover clean substrate locally first, skip paid when local removal passes measured checks,
      // and escalate ONLY clean-plate recovery when local fails, then project the exact asset locally.
      let g06LocalCleanPlate: Raster | null = null;
      let g06LocalProjected: Raster | null = null;
      if (isG06MarkReplace) {
        const { width, height } = pilotCase.source;
        const oldMarkMask = Uint8Array.from(pilotCase.defectMask, (value, index) => (
          value > 0 && permission[index]! > 0 ? 255 : 0
        ));
        g06LocalCleanPlate = buildLocalCleanPlateForMarkReplace(pilotCase.source, oldMarkMask, permission);
        g06LocalProjected = projectExplicitAssetLocally(
          g06LocalCleanPlate,
          pilotCase.asset,
          pilotCase.placementCorners,
          permission,
        );
        const oldBand = computeRing(oldMarkMask, width, height, DEFAULT_MATTE_BAND_PX);
        const oldMatte: ResolvedMatte = {
          roi: { x: 0, y: 0, width, height },
          alpha: oldMarkMask,
          band: oldBand,
          reliable: true,
        };
        const needsPaidPlate = measuredRemovalNeedsPaidPatch({
          before: pilotCase.source,
          incumbent: g06LocalCleanPlate,
          matte: oldMatte,
          core: oldMarkMask,
          donorRefused: false,
        });
        if (!needsPaidPlate && g06LocalProjected) {
          counters.localPreferredSkipped += 1;
          counters.g06LocalProjected += 1;
          receipts.push({
            id: pilotCase.id,
            bank: pilotCase.bank,
            family: pilotCase.family,
            taskKind: pilotCase.taskKind,
            isCleanSham: pilotCase.isCleanSham,
            status: 'skipped-local',
            failureReason: 'g06-local-clean-plate-wins',
            errorClass: null,
            retriesAttempted: 0,
            prompt: '',
            callsMade: 0,
            quotedMicros: 0,
            settledMicros: 0,
            cropRect: null,
            carrierSize: null,
            returnedSize: null,
            rawResponseFile: null,
            rawResponseSha256: null,
            metrics: null,
            outputSha256: sha256Hex(g06LocalProjected.data),
          });
          await flushRunReceipt();
          continue;
        }
      }

      const fallbackRaster = g06LocalProjected ?? pilotCase.incumbent;
      let completedAlpha: Uint8Array;
      let sendAlpha: Uint8Array;
      let anchorExcludeAlpha: Uint8Array | undefined;
      if (isCutoutComposite) {
        const masks = buildCompositeMasksForPilot(pilotCase);
        completedAlpha = masks.permission;
        sendAlpha = masks.registrationEditableMask;
        anchorExcludeAlpha = sendAlpha;
      } else {
        const fittedMark = pilotCase.defectMask.some(Boolean) ? pilotCase.defectMask : permission;
        const footprint = completePaidMarkFootprint({
          width: pilotCase.source.width,
          height: pilotCase.source.height,
          fittedMark,
          source: pilotCase.source.data,
          permission,
          protectedPixels: pilotCase.protectedMask,
        });
        completedAlpha = footprint.alpha;
        sendAlpha = completedAlpha;
      }
      counters.footprintCompleted += 1;

      let plan: PreparedCarrierPlan | null = null;
      let failureReason = 'no-admitted-carrier';
      try {
        if (sendAlpha.some(Boolean)) plan = preparePilotCarrier(pilotCase, sendAlpha, options.provider, options.model);
      } catch (error) {
        if (!(error instanceof PaidPatchSubjectError)) throw error;
        failureReason = 'missing-concrete-subject';
      }
      if (!plan) {
        counters.isolatedCaseFailures += 1;
        receipts.push({
          id: pilotCase.id,
          bank: pilotCase.bank,
          family: pilotCase.family,
          taskKind: pilotCase.taskKind,
          isCleanSham: pilotCase.isCleanSham,
          status: 'guard-rejected',
          failureReason,
          errorClass: null,
          retriesAttempted: 0,
          prompt: '',
          callsMade: 0,
          quotedMicros: 0,
          settledMicros: 0,
          cropRect: null,
          carrierSize: null,
          returnedSize: null,
          rawResponseFile: null,
          rawResponseSha256: null,
          metrics: null,
          outputSha256: sha256Hex(fallbackRaster.data),
        });
        await flushRunReceipt();
        continue;
      }

      const { prompt } = plan;
      const cropRect: PixelRect = plan.focus
        ? { x: plan.focus.x, y: plan.focus.y, width: plan.focus.width, height: plan.focus.height }
        : { x: 0, y: 0, width: pilotCase.source.width, height: pilotCase.source.height };

      const reservation = ledger.reserve(plan.quoteMicros);
      if (!reservation.ok) {
        receipts.push({
          id: pilotCase.id,
          bank: pilotCase.bank,
          family: pilotCase.family,
          taskKind: pilotCase.taskKind,
          isCleanSham: pilotCase.isCleanSham,
          status: 'refused-budget-or-stop',
          failureReason: reservation.reason,
          errorClass: null,
          retriesAttempted: 0,
          prompt,
          callsMade: 0,
          quotedMicros: plan.quoteMicros,
          settledMicros: 0,
          cropRect,
          carrierSize: [plan.carrierWidth, plan.carrierHeight],
          returnedSize: null,
          rawResponseFile: null,
          rawResponseSha256: null,
          metrics: null,
          outputSha256: sha256Hex(fallbackRaster.data),
        });
        await flushRunReceipt();
        continue;
      }

      counters.escalatedCases += 1;
      let callsMade = 1;
      let retriesAttempted = 0;
      let lastReservationId = reservation.id;
      let totalSettledMicros = 0;
      let totalQuotedMicros = plan.quoteMicros;
      let costStatus: PilotSpendLedgerEntry['costStatus'] = mode === 'dry-run' ? 'dry-run' : 'upper-bound';
      let reportedUsage: Readonly<Record<string, number>> | null = null;
      let decodedCandidate: { readonly width: number; readonly height: number; readonly data: Uint8Array } | null = null;
      let rawResponseFile: string | null = null;
      let rawResponseSha256: string | null = null;
      const attemptErrorClasses: PilotProviderErrorClass[] = [];

      // Flush spend-ledger reservation BEFORE invoking any provider call so an abort never loses spend.
      await emitLedgerEntry({
        event: 'call-reserved',
        caseId: pilotCase.id,
        bank: pilotCase.bank,
        callIndex: 1,
        reservationId: reservation.id,
        reservedMicros: plan.quoteMicros,
        settledMicros: null,
        costStatus: 'reserved',
        reportedUsage: null,
        outcome: 'pending',
        reason: null,
        errorClass: null,
      });

      if (mode === 'dry-run') {
        ledger.settle(reservation.id, 0);
        totalSettledMicros = 0;
        costStatus = 'dry-run';
        await emitLedgerEntry({
          event: 'call-settled',
          caseId: pilotCase.id,
          bank: pilotCase.bank,
          callIndex: 1,
          reservationId: reservation.id,
          reservedMicros: plan.quoteMicros,
          settledMicros: 0,
          costStatus: 'dry-run',
          reportedUsage: null,
          outcome: 'dry-run-ok',
          reason: null,
          errorClass: null,
        });
        decodedCandidate = {
          width: plan.carrierWidth,
          height: plan.carrierHeight,
          data: dryRunCarrierCandidate(pilotCase, plan),
        };
      } else {
        const preparedSource = prepareGeminiFullFrame(plan.cropSource, plan.mapping);
        const preparedMask = options.provider === 'gemini'
          ? prepareGeminiFullFrameMask(plan.cropMaskRgba, plan.mapping)
          : externalOpenAIMask(prepareGeminiFullFrameMask(plan.cropMaskRgba, plan.mapping), plan.carrierWidth, plan.carrierHeight);
        const callPayload: SingleCallPayload = {
          provider: options.provider,
          model: options.model,
          prompt,
          patchKind: plan.patchKind,
          sourcePngBase64: Buffer.from(encodeRgba8Png({ width: plan.carrierWidth, height: plan.carrierHeight, data: preparedSource })).toString('base64'),
          maskPngBase64: Buffer.from(encodeRgba8Png({ width: plan.carrierWidth, height: plan.carrierHeight, data: preparedMask })).toString('base64'),
          carrierWidth: plan.carrierWidth,
          carrierHeight: plan.carrierHeight,
          ratio: plan.ratio,
          imageSize: '1K',
          quality: 'high',
        };

        let activeReservationId = reservation.id;
        let activeCallIndex = 1;
        let finalReply: SingleCallReply | null = null;
        let finalFailureReason: string | null = null;
        let finalErrorClass: PilotProviderErrorClass | null = null;

        while (activeCallIndex <= MAX_CALLS_PER_CASE) {
          let reply: SingleCallReply | null = null;
          let thrownReason: string | null = null;
          try {
            reply = await invokeProvider(options.provider, callPayload);
          } catch (error: unknown) {
            thrownReason = error instanceof Error ? `provider-exception:${error.message.slice(0, 120)}` : 'provider-exception';
          }

          if (reply === null) {
            const { errorClass, retryable } = classifyProviderFailure(thrownReason ?? 'provider-exception', false);
            attemptErrorClasses.push(errorClass);
            const attemptSettled = plan.quoteMicros;
            totalSettledMicros += attemptSettled;
            costStatus = 'upper-bound';
            reportedUsage = null;
            ledger.settle(activeReservationId, attemptSettled);
            await emitLedgerEntry({
              event: 'call-settled',
              caseId: pilotCase.id,
              bank: pilotCase.bank,
              callIndex: activeCallIndex,
              reservationId: activeReservationId,
              reservedMicros: plan.quoteMicros,
              settledMicros: attemptSettled,
              costStatus,
              reportedUsage,
              outcome: 'provider-failed',
              reason: thrownReason,
              errorClass,
            });
            finalFailureReason = thrownReason;
            finalErrorClass = errorClass;

            if (retryable && activeCallIndex < MAX_CALLS_PER_CASE && ledger.canAfford(plan.quoteMicros)) {
              const retryRes = ledger.reserve(plan.quoteMicros);
              if (retryRes.ok) {
                retriesAttempted += 1;
                counters.providerRetries += 1;
                callsMade += 1;
                totalQuotedMicros += plan.quoteMicros;
                activeCallIndex += 1;
                activeReservationId = retryRes.id;
                lastReservationId = retryRes.id;
                if (retryBackoffMs > 0) await sleepFn(retryBackoffMs);
                await emitLedgerEntry({
                  event: 'call-reserved',
                  caseId: pilotCase.id,
                  bank: pilotCase.bank,
                  callIndex: activeCallIndex,
                  reservationId: activeReservationId,
                  reservedMicros: plan.quoteMicros,
                  settledMicros: null,
                  costStatus: 'reserved',
                  reportedUsage: null,
                  outcome: 'pending',
                  reason: `retry-after:${errorClass}`,
                  errorClass,
                });
                continue;
              }
            }
            break;
          }

          const attemptSettled = reply.chargedMicros;
          totalSettledMicros += attemptSettled;
          costStatus = reply.costStatus;
          reportedUsage = reply.reportedUsage ?? null;
          ledger.settle(activeReservationId, attemptSettled);

          if (reply.ok && reply.imageBase64) {
            await emitLedgerEntry({
              event: 'call-settled',
              caseId: pilotCase.id,
              bank: pilotCase.bank,
              callIndex: activeCallIndex,
              reservationId: activeReservationId,
              reservedMicros: plan.quoteMicros,
              settledMicros: attemptSettled,
              costStatus,
              reportedUsage,
              outcome: 'provider-ok',
              reason: null,
              errorClass: null,
            });
            finalReply = reply;
            finalFailureReason = null;
            finalErrorClass = null;
            break;
          }

          const reason = reply.errorReason ?? 'provider-failed';
          const classified = classifyProviderFailure(reason, reply.fatalBillingOrAuth === true);
          const errorClass = reply.errorClass ?? classified.errorClass;
          const retryable = reply.fatalBillingOrAuth === true ? false : classified.retryable;
          attemptErrorClasses.push(errorClass);
          await emitLedgerEntry({
            event: 'call-settled',
            caseId: pilotCase.id,
            bank: pilotCase.bank,
            callIndex: activeCallIndex,
            reservationId: activeReservationId,
            reservedMicros: plan.quoteMicros,
            settledMicros: attemptSettled,
            costStatus,
            reportedUsage,
            outcome: 'provider-failed',
            reason,
            errorClass,
          });
          finalFailureReason = reason;
          finalErrorClass = errorClass;

          if (retryable && activeCallIndex < MAX_CALLS_PER_CASE && ledger.canAfford(plan.quoteMicros)) {
            const retryRes = ledger.reserve(plan.quoteMicros);
            if (retryRes.ok) {
              retriesAttempted += 1;
              counters.providerRetries += 1;
              callsMade += 1;
              totalQuotedMicros += plan.quoteMicros;
              activeCallIndex += 1;
              activeReservationId = retryRes.id;
              lastReservationId = retryRes.id;
              if (retryBackoffMs > 0) await sleepFn(retryBackoffMs);
              await emitLedgerEntry({
                event: 'call-reserved',
                caseId: pilotCase.id,
                bank: pilotCase.bank,
                callIndex: activeCallIndex,
                reservationId: activeReservationId,
                reservedMicros: plan.quoteMicros,
                settledMicros: null,
                costStatus: 'reserved',
                reportedUsage: null,
                outcome: 'pending',
                reason: `retry-after:${errorClass}`,
                errorClass,
              });
              continue;
            }
          }
          break;
        }

        if (!finalReply || !finalReply.imageBase64) {
          const reason = finalFailureReason ?? 'provider-failed';
          ledger.recordEscalationOutcome({ collateralViolation: false, transportOrGuardFailed: true, improvedOverIncumbent: false });
          counters.isolatedCaseFailures += 1;
          await emitLedgerEntry({
            event: 'case-outcome',
            caseId: pilotCase.id,
            bank: pilotCase.bank,
            callIndex: callsMade,
            reservationId: lastReservationId,
            reservedMicros: totalQuotedMicros,
            settledMicros: totalSettledMicros,
            costStatus,
            reportedUsage,
            outcome: 'provider-failed',
            reason,
            errorClass: finalErrorClass,
          });
          receipts.push({
            id: pilotCase.id,
            bank: pilotCase.bank,
            family: pilotCase.family,
            taskKind: pilotCase.taskKind,
            isCleanSham: pilotCase.isCleanSham,
            status: 'provider-failed',
            failureReason: reason,
            errorClass: finalErrorClass,
            retriesAttempted,
            attemptErrorClasses: Object.freeze([...attemptErrorClasses]),
            prompt,
            callsMade,
            quotedMicros: totalQuotedMicros,
            settledMicros: totalSettledMicros,
            cropRect,
            carrierSize: [plan.carrierWidth, plan.carrierHeight],
            returnedSize: null,
            rawResponseFile: null,
            rawResponseSha256: null,
            metrics: null,
            outputSha256: sha256Hex(fallbackRaster.data),
          });
          await flushRunReceipt();
          continue;
        }

        const rawBytes = Buffer.from(finalReply.imageBase64, 'base64');
        const mimeType: 'image/jpeg' | 'image/png' = finalReply.mimeType === 'image/png' ? 'image/png' : 'image/jpeg';
        rawResponseSha256 = sha256Hex(rawBytes);
        // Persist raw provider response bytes before decode/registration so rejected outputs remain replayable offline.
        if (outDirResolved) {
          const rawDir = join(outDirResolved, RAW_RESPONSES_DIRNAME);
          await mkdir(rawDir, { recursive: true });
          const safeId = pilotCase.id.replace(/[^a-zA-Z0-9._-]/gu, '_');
          const ext = mimeType === 'image/png' ? 'png' : 'jpg';
          const relativePath = join(RAW_RESPONSES_DIRNAME, `${safeId}.${ext}`);
          await writeFile(join(outDirResolved, relativePath), rawBytes);
          rawResponseFile = relativePath;
          counters.rawResponsesSaved += 1;
        }

        try {
          decodedCandidate = await decodePilotCandidateImage(rawBytes, mimeType);
        } catch (error: unknown) {
          const reason = error instanceof Error ? `decode-failed:${error.message.slice(0, 120)}` : 'decode-failed';
          ledger.recordEscalationOutcome({ collateralViolation: false, transportOrGuardFailed: true, improvedOverIncumbent: false });
          counters.isolatedCaseFailures += 1;
          await emitLedgerEntry({
            event: 'case-outcome',
            caseId: pilotCase.id,
            bank: pilotCase.bank,
            callIndex: callsMade,
            reservationId: lastReservationId,
            reservedMicros: totalQuotedMicros,
            settledMicros: totalSettledMicros,
            costStatus,
            reportedUsage,
            outcome: 'guard-rejected',
            reason,
            errorClass: 'invalid-envelope',
          });
          receipts.push({
            id: pilotCase.id,
            bank: pilotCase.bank,
            family: pilotCase.family,
            taskKind: pilotCase.taskKind,
            isCleanSham: pilotCase.isCleanSham,
            status: 'guard-rejected',
            failureReason: reason,
            errorClass: 'invalid-envelope',
            retriesAttempted,
            attemptErrorClasses: Object.freeze([...attemptErrorClasses]),
            prompt,
            callsMade,
            quotedMicros: totalQuotedMicros,
            settledMicros: totalSettledMicros,
            cropRect,
            carrierSize: [plan.carrierWidth, plan.carrierHeight],
            returnedSize: null,
            rawResponseFile,
            rawResponseSha256,
            metrics: null,
            outputSha256: sha256Hex(fallbackRaster.data),
          });
          await flushRunReceipt();
          continue;
        }
      }

      // Per-case isolation around registration, G07 composite grounding / B13 blend, truth-free selection, and repair.
      try {
        let result = applyCoreFlowReturnPipeline({
          pilotCase,
          completedAlpha,
          anchorExcludeAlpha,
          plan,
          carrierCandidateRgba: decodedCandidate.data,
          candidateWidth: decodedCandidate.width,
          candidateHeight: decodedCandidate.height,
          prompt,
          ...(isG06MarkReplace && g06LocalCleanPlate
            ? { cleanPlateMode: true, localComparisonRaster: g06LocalCleanPlate }
            : {}),
        });
        if (isG06MarkReplace) {
          const projected = projectExplicitAssetLocally(
            result.finalRaster,
            pilotCase.asset,
            pilotCase.placementCorners,
            permission,
          );
          if (projected) {
            counters.g06LocalProjected += 1;
            const evalMask = pilotCase.defectMask.some(Boolean) ? pilotCase.defectMask : completedAlpha;
            result = {
              ...result,
              paidFinalMae: pilotCase.truth ? rgbMae(projected, pilotCase.truth, evalMask) : null,
              finalRaster: projected,
            };
          }
        }
        counters.registrationChecked += 1;
        if (result.registration.reRegistered) counters.registrationReRegistered += 1;
        if (result.registration.subjectAnchored) counters.subjectAnchoredRegistrations += 1;
        if (!result.alignedOk) counters.registrationRejected += 1;
        if (result.g07Grounded) counters.g07Grounded += 1;
        if (result.alignedOk && result.rejectedReason !== 'boundary-spill-rejected') {
          counters.b13Blended += 1;
          counters.hallucinationChecked += 1;
          counters.pixelLockVerified += 1;
          counters.selectionChecked += 1;
          if (result.selectionWinner === 'paid') counters.selectionKeptPaid += 1;
          else counters.selectionKeptLocal += 1;
        }

        const collateralViolation = result.outsideAuthorizedMaxDelta > 0 || result.alphaDeltaMax > 0;
        const improved = result.localMae !== null && result.paidFinalMae !== null
          ? result.paidFinalMae < result.localMae
          : result.rejectedReason === null;
        ledger.recordEscalationOutcome({
          collateralViolation,
          transportOrGuardFailed: result.rejectedReason !== null,
          improvedOverIncumbent: improved,
        });

        const status: PilotCaseReceipt['status'] = result.rejectedReason !== null
          ? 'guard-rejected'
          : mode === 'dry-run'
            ? 'dry-run-ok'
            : 'live-ok';
        if (result.rejectedReason !== null) counters.isolatedCaseFailures += 1;

        await emitLedgerEntry({
          event: 'case-outcome',
          caseId: pilotCase.id,
          bank: pilotCase.bank,
          callIndex: callsMade,
          reservationId: lastReservationId,
          reservedMicros: totalQuotedMicros,
          settledMicros: totalSettledMicros,
          costStatus,
          reportedUsage,
          outcome: status,
          reason: result.rejectedReasonCode ?? result.rejectedReason,
          errorClass: null,
        });

        const { finalRaster, ...metricsOnly } = result;
        receipts.push({
          id: pilotCase.id,
          bank: pilotCase.bank,
          family: pilotCase.family,
          taskKind: pilotCase.taskKind,
          isCleanSham: pilotCase.isCleanSham,
          status,
          failureReason: result.rejectedReason,
          errorClass: null,
          retriesAttempted,
          ...(attemptErrorClasses.length > 0 ? { attemptErrorClasses: Object.freeze([...attemptErrorClasses]) } : {}),
          prompt,
          callsMade,
          quotedMicros: totalQuotedMicros,
          settledMicros: totalSettledMicros,
          cropRect,
          carrierSize: [plan.carrierWidth, plan.carrierHeight],
          returnedSize: [decodedCandidate.width, decodedCandidate.height],
          rawResponseFile,
          rawResponseSha256,
          metrics: metricsOnly,
          outputSha256: sha256Hex(finalRaster.data),
        });
      } catch (error: unknown) {
        const reason = error instanceof Error ? `pipeline-error:${error.message.slice(0, 120)}` : 'pipeline-error';
        ledger.recordEscalationOutcome({ collateralViolation: false, transportOrGuardFailed: true, improvedOverIncumbent: false });
        counters.isolatedCaseFailures += 1;
        await emitLedgerEntry({
          event: 'case-outcome',
          caseId: pilotCase.id,
          bank: pilotCase.bank,
          callIndex: callsMade,
          reservationId: lastReservationId,
          reservedMicros: totalQuotedMicros,
          settledMicros: totalSettledMicros,
          costStatus,
          reportedUsage,
          outcome: 'guard-rejected',
          reason,
          errorClass: null,
        });
        receipts.push({
          id: pilotCase.id,
          bank: pilotCase.bank,
          family: pilotCase.family,
          taskKind: pilotCase.taskKind,
          isCleanSham: pilotCase.isCleanSham,
          status: 'guard-rejected',
          failureReason: reason,
          errorClass: null,
          retriesAttempted,
          ...(attemptErrorClasses.length > 0 ? { attemptErrorClasses: Object.freeze([...attemptErrorClasses]) } : {}),
          prompt,
          callsMade,
          quotedMicros: totalQuotedMicros,
          settledMicros: totalSettledMicros,
          cropRect,
          carrierSize: [plan.carrierWidth, plan.carrierHeight],
          returnedSize: [decodedCandidate.width, decodedCandidate.height],
          rawResponseFile,
          rawResponseSha256,
          metrics: null,
          outputSha256: sha256Hex(fallbackRaster.data),
        });
      }
      await flushRunReceipt();
    }
  } finally {
    await flushRunReceipt();
  }

  return buildRunReceipt();
}

async function main(argv: readonly string[]): Promise<void> {
  const options = parsePilotCliArgs(argv);
  if (options.mode === 'internal-single-call') {
    await runInternalSingleCall();
    return;
  }
  const receipt = await runPilot(options);
  const summary = {
    mode: receipt.mode,
    provider: receipt.provider,
    model: receipt.model,
    totalCases: receipt.executionCounters.totalCases,
    escalatedCases: receipt.executionCounters.escalatedCases,
    cleanShamSkipped: receipt.executionCounters.cleanShamSkipped,
    localPreferredSkipped: receipt.executionCounters.localPreferredSkipped,
    g06LocalProjected: receipt.executionCounters.g06LocalProjected,
    registrationChecked: receipt.executionCounters.registrationChecked,
    registrationReRegistered: receipt.executionCounters.registrationReRegistered,
    registrationRejected: receipt.executionCounters.registrationRejected,
    subjectAnchoredRegistrations: receipt.executionCounters.subjectAnchoredRegistrations,
    g07Grounded: receipt.executionCounters.g07Grounded,
    rawResponsesSaved: receipt.executionCounters.rawResponsesSaved,
    b13Blended: receipt.executionCounters.b13Blended,
    pixelLockVerified: receipt.executionCounters.pixelLockVerified,
    selectionChecked: receipt.executionCounters.selectionChecked,
    selectionKeptPaid: receipt.executionCounters.selectionKeptPaid,
    selectionKeptLocal: receipt.executionCounters.selectionKeptLocal,
    providerRetries: receipt.executionCounters.providerRetries,
    isolatedCaseFailures: receipt.executionCounters.isolatedCaseFailures,
    spendLedgerFlushed: receipt.executionCounters.spendLedgerFlushed,
    settledMicros: receipt.spend.settledMicros,
    spendCapMicros: receipt.spend.spendCapMicros,
    earlyStopReason: receipt.spend.earlyStopReason,
    pathGuard: receipt.pathGuard,
  };
  process.stdout.write(`${JSON.stringify(summary)}\n`);
}

function directCliArgs(): readonly string[] | null {
  if (process.env.VITEST) return null;
  const selfPath = fileURLToPath(import.meta.url);
  const index = process.argv.findIndex((entry, pos) => pos >= 1 && !entry.startsWith('-') && resolve(entry) === selfPath);
  if (index < 1) return null;
  const rest = process.argv.slice(index + 1);
  return rest[0] === '--' ? rest.slice(1) : rest;
}

const cliArgs = directCliArgs();
if (cliArgs !== null) {
  main(cliArgs).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : 'Pilot execution failed.';
    process.stderr.write(`${message}\n`);
    process.exitCode = 2;
  });
}
