import { createHash, randomBytes } from 'node:crypto';
import {
  closeSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statfsSync, statSync,
  unlinkSync, utimesSync, writeSync,
} from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RAW_WASM_SHA256 } from '@/lib/image/rawImageDecode';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { methodErrorDiagnostic } from '@/lib/automation/generalImage/methodInvocation';
import { runLocalMethod, type LocalMethodRunOptions, type LocalMethodCapabilitySessionHandle, type LocalMethodResult, type LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import { openMethodCapabilitySessions } from '@/lib/automation/generalImage/methodCapabilitySessions';
import type { CapabilitySandboxFactory } from '@/lib/automation/generalImage/capability/capabilityProof';
import { parseStoredGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import { smallerLocalMethodCanvas } from '@/lib/automation/generalImage/methodLocalFraming';
import { GENERAL_IMAGE_METHOD_MARK_LIMITS } from '@/lib/automation/generalImage/methodRecipeTypes';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import type { RoleProgram } from '@/lib/automation/generalImage/roleProgramTypes';
import {
  admittedMatteConfidence, assessSubjectMatte, consolidateSubjectMatte, localMethodWorkingSource, methodRequiresSubject, resampleAlphaArea,
  type LocalMethodMarkEvidence,
} from '@/lib/automation/generalImage/methodLocalSubject';
import { buildLocalMethodMarkEvidence, type BrandMarkSet } from '@/lib/automation/generalImage/methodBrandMarks';
import { resolveMethodSubject, type MethodSamPort, type SubjectAdmissionRecord } from '@/lib/automation/generalImage/methodLocalSam';
import { METHOD_SAM_VERSION } from '@/lib/automation/generalImage/methodSamProtocol';
import { SAM31_VERSION } from '@/lib/segmentation/sam31Protocol';
import { isProductSubjectPrompt } from '@/lib/automation/generalImage/methodRecipeProtocol';
import {
  BrowserColorDecoderUnavailableError, type BrowserColorDecoder, type DecodedSource, type DecodeResult,
} from '../marketplaceBatch/decode';
import { engineSettingsPath, readEngineSettings } from '../generalImageWorker/engineSettings';
import { Sam31Runner } from '../generalImageWorker/sam31Runner';
import type { LocalObjectModelPorts } from '@/lib/segmentation/localObjectSubject';
import { openLocalObjectModel } from '../marketplaceBatch/localObjectModel';
import { readPng } from '../marketplaceBatch/sourceGuard';
import { openNodeCapabilitySandbox } from './capabilityNodeSandbox';
import { hasLifestyleSceneEvidence, LIFESTYLE_SOURCE_HOLD } from './lifestyleSource';
import { decodeSourceSrgbOrRaw } from './rawSource';

export function reportMethodExecutionError(error: unknown): void {
  if (process.env.NODE_ENV === 'development') console.error('Method failed unexpectedly.', methodErrorDiagnostic(error));
}

/** Local matte sources beyond the classical routes. The photos stay on this machine. */
export interface CatalogueSubjectSupport {
  /** The installed local SAM 3.1 child, used when the classical cutout needs help. */
  readonly segmenter?: MethodSamPort;
  /** A directory of agent-supplied mattes, each named `<sha256 of the original file bytes>.png`. */
  readonly matteDirectory?: string;
  /** The on-device object model, used after the classical routes and any applicable SAM 3.1 attempt. */
  readonly objectModel?: LocalObjectModelPorts;
}
export interface CatalogueMethodInput {
  readonly method: unknown;
  readonly roleProgram?: RoleProgram;
  readonly baseline?: number;
  readonly onProgramRendered?: LocalMethodRunOptions['onProgramRendered'];
  readonly bytes: Uint8Array;
  readonly parameters?: Readonly<Record<string, number | boolean | string>>;
  readonly allowSmaller?: boolean;
  /** A catalogue release run: a smaller frame must keep its shorter edge at `CATALOGUE_RELEASE_MIN_EDGE` or more. */
  readonly catalogueRelease?: boolean;
  /** Optional reusable colour decoder; otherwise the shared decoder owns its lifetime. */
  readonly colorDecoder?: () => Promise<BrowserColorDecoder>;
  readonly subject?: CatalogueSubjectSupport;
  readonly subjectOverride?: string;
  readonly markSet?: BrandMarkSet;
  readonly markEvidence?: LocalMethodMarkEvidence;
  /** Optional long-lived Node sandbox sessions owned by the caller (for example a CLI worker). */
  readonly capabilitySessions?: ReadonlyMap<string, LocalMethodCapabilitySessionHandle>;
  /** Precomputed set-reducer summaries keyed by `capabilityId` for `photo-and-set-summary` capabilities. */
  readonly capabilitySetSummaries?: Readonly<Record<string, Uint8Array>>;
  /** Optional override for the Node child-process capability sandbox opener. */
  readonly openCapabilitySandbox?: CapabilitySandboxFactory;
  /** This keep-logo run is the release retry of a remove Look, so corner marks are still set aside. */
  readonly releaseRetryOfRemoveLook?: boolean;
}
type Evidence = NonNullable<LocalMethodSource['evidence']>;
type Source = { width: number; height: number; rgba: Uint8Array; markEvidence?: LocalMethodMarkEvidence };

async function suppliedMatte(directory: string, digest: string, width: number, height: number): Promise<Uint8Array | 'wrong-size' | null> {
  let bytes: Buffer;
  try { bytes = await readFile(join(directory, digest + '.png')); } catch { return null; }
  const png = readPng(bytes);
  if (png.width !== width || png.height !== height) return 'wrong-size';
  const out = new Uint8Array(width * height);
  let alphaUsed = false;
  for (let i = 0; i < out.length; i++) if (png.data[i * 4 + 3] !== 255) { alphaUsed = true; break; }
  // A transparent PNG carries the matte in alpha; an opaque one is a grey mask.
  for (let i = 0; i < out.length; i++) out[i] = png.data[i * 4 + (alphaUsed ? 3 : 0)]!;
  return out;
}

/**
 * A digest-bound matte is an explicit answer for that source. Otherwise the shared automatic routes try classical
 * separation, SAM 3.1 and IS-Net in order. The receipt names the route.
 */
export async function resolveCatalogueSubject(
  method: unknown,
  source: Source,
  originalByteDigest: string,
  support: CatalogueSubjectSupport,
  subjectOverride?: string,
  capabilityOptions?: {
    readonly capabilitySessions?: ReadonlyMap<string, LocalMethodCapabilitySessionHandle>;
    readonly openCapabilitySandbox?: CapabilitySandboxFactory;
    readonly releaseRetryOfRemoveLook?: boolean;
  },
  onSceneEvidence?: NonNullable<Parameters<typeof resolveMethodSubject>[2]>['onSceneEvidence'],
): Promise<{ evidence: Evidence; record: SubjectAdmissionRecord } | null> {
  const parsed = parseStoredGeneralImageMethodDefinition(method);
  if (!parsed || parsed.schema !== 'general-image-method-v6') return null;
  const artifact = parsed.artifact;
  if (!methodRequiresSubject(artifact)) return null;
  if (subjectOverride !== undefined && !isProductSubjectPrompt(subjectOverride)) throw new Error('Invalid product noun override.');

  if (support.matteDirectory) {
    const supplied = await suppliedMatte(support.matteDirectory, originalByteDigest, source.width, source.height);
    if (supplied) {
      const bound = { width: source.width, height: source.height, pixelDigest: await sha256Bytes(source.rgba) };
      const route = 'supplied-matte';
      if (supplied === 'wrong-size') return { evidence: { ...bound, route, refusalReason: 'supplied-matte-size-mismatch' }, record: { route, classicalReason: null, attempts: [] } };
      const working = localMethodWorkingSource(source);
      const small = resampleAlphaArea(supplied, source.width, source.height, working.width, working.height);
      const { pieces } = consolidateSubjectMatte(small, working.width, working.height);
      const { measures, reason } = assessSubjectMatte(working, small, { pieces });
      // A supplied matte is the agent's explicit answer: when it fails, the row stops rather than quietly using another.
      const record = { route, classicalReason: null, attempts: [{ route, reason, measures }] };
      return { evidence: { ...bound, route, ...(reason ? { refusalReason: 'supplied-matte: ' + reason }
        : { alpha: supplied, confidence: admittedMatteConfidence(measures) }) }, record };
    }
  }
  const { segmenter, objectModel } = support;
  return resolveMethodSubject(artifact, source, {
    segmenter,
    subjectOverride,
    onSceneEvidence,
    getObjectModel: objectModel ? () => objectModel : undefined,
    ...(capabilityOptions?.capabilitySessions ? { capabilitySessions: capabilityOptions.capabilitySessions } : {}),
    ...(capabilityOptions?.openCapabilitySandbox ? { openCapabilitySandbox: capabilityOptions.openCapabilitySandbox } : {}),
    ...(capabilityOptions?.releaseRetryOfRemoveLook ? { releaseRetryOfRemoveLook: true } : {}),
  });
}

export type CatalogueFramingFallback = 'smaller-frame' | 'limited-enlargement' | 'keep-size';

/** Marketplaces offer zoom only from 1000 px on the shorter edge, so a release never ships a smaller frame below it. */
export const CATALOGUE_RELEASE_MIN_EDGE = 1000;
/** How far under the Look's share of the frame a product may fall before a smaller frame shows it better. */
export const CATALOGUE_SIZE_GAP = 0.04;

type LocalMethod = Extract<GeneralImageMethodDefinition, { schema: 'general-image-method-v6' }>;
interface SmallProductFit { readonly method: LocalMethod; readonly margin?: number; readonly kind: 'limited-enlargement' | 'keep-size' }

const lookMargin = (method: LocalMethod, parameters: CatalogueMethodInput['parameters']): number | null => {
  const frame = method.artifact.helpers.find(helper => helper.op === 'frame-subject');
  if (frame?.op !== 'frame-subject') return null;
  const binding = frame.margin;
  const value = typeof binding === 'number' ? binding
    : parameters?.[binding.parameter] ?? method.parameters.find(parameter => parameter.name === binding.parameter)?.default;
  return typeof value === 'number' ? value : null;
};

/**
 * The ways a release may finish a product that needs more enlargement than its Look allows, best first. The Look's own
 * frame with a wider margin is best while the product stays near the Look's share of it. Past that a smaller frame of the
 * same shape (never under the release minimum) keeps the product's share, then the full frame at the limit, then native
 * scale. `needs` is recorded to two decimals, so every size errs small and none asks for more than the limit.
 */
function smallProductFits(method: LocalMethod, parameters: CatalogueMethodInput['parameters'], needs: number, limit: number): SmallProductFit[] {
  const margin = lookMargin(method, parameters);
  if (margin === null) return [];
  const { artifact } = method, { width, height } = artifact.targetProfile;
  const most = needs + 0.005, share = 1 - 2 * margin;
  const parse = (value: unknown): LocalMethod | null => {
    const parsed = parseStoredGeneralImageMethodDefinition(value);
    return parsed?.schema === 'general-image-method-v6' ? parsed : null;
  };
  const enlarged = (canvas: { width: number; height: number }): SmallProductFit[] => {
    const needed = most * Math.max(canvas.width / width, canvas.height / height);
    const targetProfile = { ...artifact.targetProfile, ...canvas };
    if (needed <= limit) {
      const fitted = parse({ ...method, artifact: { ...artifact, targetProfile } });
      return fitted ? [{ method: fitted, kind: 'limited-enlargement' }] : [];
    }
    if (limit <= 1) return [];
    const wider = Math.ceil((1 - share * limit / needed) / 2 * 10_000) / 10_000;
    const fitted = parse({ ...method, artifact: { ...artifact, targetProfile,
      helpers: artifact.helpers.map(helper => helper.op === 'frame-subject' ? { ...helper, margin: wider } : helper) } });
    return fitted ? [{ method: fitted, margin: wider, kind: 'limited-enlargement' }] : [];
  };
  const native = (canvas: { width: number; height: number }): SmallProductFit[] => {
    const fitted = parse({ ...method, artifact: { ...artifact, targetProfile: { ...artifact.targetProfile, ...canvas },
      whenTooSmall: 'keep-size', keepSizeMinFill: GENERAL_IMAGE_METHOD_MARK_LIMITS.minKeepSizeMinFill } });
    return fitted ? [{ method: fitted, kind: 'keep-size' }] : [];
  };
  const full = { width, height };
  const shrink = Math.min(1, Math.max(limit / most, CATALOGUE_RELEASE_MIN_EDGE / Math.min(width, height)));
  const smaller = { width: Math.floor(width * shrink + 1e-6), height: Math.floor(height * shrink + 1e-6) };
  const near = share - share * limit / most <= CATALOGUE_SIZE_GAP;
  if (near || shrink === 1) return [...enlarged(full), ...native(full)];
  return [...enlarged(smaller), ...enlarged(full), ...native(smaller), ...native(full)];
}

type CatalogueMethodResult = LocalMethodResult & {
  readonly holdReason?: typeof LIFESTYLE_SOURCE_HOLD;
  readonly receipt: LocalMethodResult['receipt'] & { readonly subjectAdmission?: SubjectAdmissionRecord };
  readonly framingFallback?: {
    readonly kind: CatalogueFramingFallback;
    readonly method: GeneralImageMethodDefinition;
  };
};

/** Detached candidates only. Delivery and native project serialization belong to the explicit CLI destination path. */
export async function prepareCatalogueMethod(input: CatalogueMethodInput): Promise<CatalogueMethodResult | {
  readonly framingFallback?: never;
  readonly holdReason?: never;
  readonly status: 'needs-check'; readonly receipt: { readonly originalByteDigest: string; readonly failures: readonly string[] };
}> {
  const bytes = input.bytes.slice();
  const originalByteDigest = createHash('sha256').update(bytes).digest('hex');
  let decoded: DecodeResult;
  // The photo's last decode in a run: a set or caption scan may already have cached these pixels.
  try { decoded = await decodeSourceSrgbCached(bytes, input.colorDecoder, 'consume'); }
  catch (error) {
    if (!(error instanceof BrowserColorDecoderUnavailableError)) throw error;
    return { status: 'needs-check', receipt: { originalByteDigest, failures: ['colour-managed-intake-unavailable'] } };
  }
  if (!decoded.ok) return { status: 'needs-check', receipt: { originalByteDigest, failures: [decoded.reason] } };
  const { source } = decoded;
  const pixelDigest = await sha256Bytes(source.rgba);
  const markEvidence = input.markEvidence ?? (input.markSet ? await buildLocalMethodMarkEvidence(source, input.markSet, pixelDigest) : undefined);
  const sourceWithMark: Source = markEvidence ? { ...source, markEvidence } : source;
  const parsedMethod = parseStoredGeneralImageMethodDefinition(input.method);
  const boundCapabilities = parsedMethod?.schema === 'general-image-method-v6'
    ? (parsedMethod.artifact.capabilities ?? [])
    : [];
  let ownedSessions: { readonly sessions: Map<string, LocalMethodCapabilitySessionHandle>; close(): Promise<void> } | null = null;
  let activeCapabilitySessions = input.capabilitySessions;
  try {
    if (boundCapabilities.length > 0 && !activeCapabilitySessions) {
      ownedSessions = await openMethodCapabilitySessions(boundCapabilities, {
        openSandbox: input.openCapabilitySandbox ?? (def => openNodeCapabilitySandbox(def)),
        precomputedSummaries: input.capabilitySetSummaries,
      });
      activeCapabilitySessions = ownedSessions.sessions;
    }
    const capabilityOptions = {
      ...(activeCapabilitySessions && activeCapabilitySessions.size > 0 ? { capabilitySessions: activeCapabilitySessions } : {}),
      ...(input.roleProgram ? { roleProgram: input.roleProgram } : {}),
      ...(input.baseline !== undefined ? { baseline: input.baseline } : {}),
      ...(input.onProgramRendered ? { onProgramRendered: input.onProgramRendered } : {}),
      ...(input.releaseRetryOfRemoveLook ? { releaseRetryOfRemoveLook: true } : {}),
    };
    let lifestyleSource = false;
    const subject = input.subject
      ? await resolveCatalogueSubject(input.method, sourceWithMark, originalByteDigest, input.subject, input.subjectOverride, capabilityOptions,
        (scene, hasPerson, frameContact) => { lifestyleSource = hasLifestyleSceneEvidence(scene, hasPerson, frameContact); })
      : null;
    const methodSource: LocalMethodSource = { width: source.width, height: source.height, rgba: source.rgba, identity: originalByteDigest,
      revision: originalByteDigest, originalByteDigest, originalByteLength: bytes.byteLength,
      ...(source.colorProfile ? { originalProfile: source.colorProfile } : {}),
      ...(subject ? { evidence: subject.evidence } : {}),
      ...(markEvidence ? { markEvidence } : {}),
      decoder: source.colorProfile ? 'marketplace-colour-managed-srgb-v1' : 'marketplace-srgb-v1', orientation: source.orientation, profile: 'srgb' };
    // The decoded buffer is this call's alone and nothing writes it, so every run reads it in place.
    const run = (method: unknown, options: LocalMethodRunOptions = capabilityOptions) =>
      runLocalMethod(method, methodSource, input.parameters, reportMethodExecutionError, { ...options, sourceOwned: true });
    const tooSmall = (value: LocalMethodResult) => value.status === 'needs-check'
      ? value.receipt.failures.length === 1 && value.receipt.failures[0] === 'source-enlargement-required'
      : value.receipt.derived?.marginAdjusted === true;
    /** A release finishes every product it can within the Look's limit; size alone never leaves a photo for a person. */
    const finishSmallProduct = async (look: LocalMethod, first: LocalMethodResult): Promise<CatalogueMethodResult> => {
      const { width, height } = look.artifact.targetProfile;
      const canvas = smallerLocalMethodCanvas(look.artifact.targetProfile, methodSource);
      let method = look, held: CatalogueMethodResult = first;
      if (canvas && Math.min(canvas.width, canvas.height) >= CATALOGUE_RELEASE_MIN_EDGE) {
        const fitted = parseStoredGeneralImageMethodDefinition({ ...look, artifact: { ...look.artifact, targetProfile: { ...look.artifact.targetProfile, ...canvas } } });
        if (fitted?.schema === 'general-image-method-v6') {
          method = fitted;
          const retry = await run(fitted);
          if (retry.status === 'checks-passed' && !tooSmall(retry)) return { ...retry, framingFallback: { kind: 'smaller-frame', method: fitted } };
          // A later check can reveal a separate problem once the photo fits the frame.
          if (!tooSmall(retry) && first.status === 'needs-check') return retry;
          if (tooSmall(retry)) held = retry;
          else method = look;
        }
      }
      let { requiredEnlargement: needs, enlargementLimit: limit } = held.receipt;
      if (needs === undefined || limit === undefined) {
        // A keep-size Look does not record what it needed; the same Look without that setting does.
        const { whenTooSmall: _whenTooSmall, keepSizeMinFill: _keepSizeMinFill, ...artifact } = method.artifact;
        ({ requiredEnlargement: needs, enlargementLimit: limit } = (await run({ ...method, artifact })).receipt);
      }
      const { roleProgram } = input;
      let refused: LocalMethodResult | undefined;
      for (const fit of needs === undefined || limit === undefined ? [] : smallProductFits(method, input.parameters, needs, limit)) {
        // The compiled program carries the Look's margin, and the runner refuses a program whose margin is not the frame's.
        const retry = await run(fit.method, fit.margin !== undefined && roleProgram?.reframe?.kind === 'frame'
          ? { ...capabilityOptions, roleProgram: { ...roleProgram, reframe: { ...roleProgram.reframe, margin: fit.margin } } } : capabilityOptions);
        if (retry.status === 'checks-passed') return { ...retry, framingFallback: { kind: fit.kind, method: fit.method } };
        // Once the product fits, a later check's refusal is the photo's real reason, and lets the release keep a logo it cannot remove.
        if (!tooSmall(retry)) refused ??= retry;
      }
      const kept = method.artifact.targetProfile;
      return held.status === 'checks-passed'
        ? { ...held, framingFallback: { kind: kept.width === width && kept.height === height ? 'keep-size' : 'smaller-frame', method } } : refused ?? held;
    };
    let result: CatalogueMethodResult = await run(input.method);
    // A ground line is placed inside the Look's own margin, so a baseline release keeps the older steps below.
    if (input.catalogueRelease && input.allowSmaller && input.baseline === undefined && parsedMethod?.schema === 'general-image-method-v6') {
      if (tooSmall(result)) result = await finishSmallProduct(parsedMethod, result);
    } else if (input.allowSmaller && parsedMethod?.schema === 'general-image-method-v6' && result.status === 'needs-check'
      && result.receipt.failures.length === 1 && result.receipt.failures[0] === 'source-enlargement-required') {
      const { artifact } = parsedMethod;
      const target = artifact.targetProfile;
      const smaller = smallerLocalMethodCanvas(target, methodSource);
      // A release never ships a smaller frame below the minimum. There the product may still go on the Look's own frame
      // at native scale (never enlarged) when it fills enough of it; otherwise the photo keeps its first-pass hold.
      const size = smaller && input.catalogueRelease && Math.min(smaller.width, smaller.height) < CATALOGUE_RELEASE_MIN_EDGE ? null : smaller;
      const keepSizeEligible = result.receipt.keepSizeEligible === true;
      const kind = smaller && !size ? (keepSizeEligible ? 'keep-size' : null) : size ? 'smaller-frame'
        : methodSource.width >= target.width && methodSource.height >= target.height && keepSizeEligible
          ? 'keep-size' : null;
      if (kind) {
        const retryArtifact = size ? { ...artifact, targetProfile: { ...target, ...size } }
          : { ...artifact, whenTooSmall: 'keep-size' };
        const retryMethod = parseStoredGeneralImageMethodDefinition({ ...parsedMethod, artifact: retryArtifact });
        if (retryMethod) {
          const retry = await run(retryMethod);
          if (retry.status === 'checks-passed') {
            result = { ...retry, framingFallback: { kind, method: retryMethod } };
          } else if (kind === 'smaller-frame') {
            // A later check can reveal a separate problem once the photo fits the frame.
            result = { status: retry.status, receipt: retry.receipt };
            // The smaller frame can still need enlargement; a product that fills it well enough is kept at native scale.
            if (size && retry.status === 'needs-check' && retry.receipt.failures.length === 1
              && retry.receipt.failures[0] === 'source-enlargement-required' && retry.receipt.keepSizeEligible === true) {
              const keepSizeMethod = parseStoredGeneralImageMethodDefinition({ ...parsedMethod,
                artifact: { ...artifact, targetProfile: { ...target, ...size }, whenTooSmall: 'keep-size' } });
              const keepSize = keepSizeMethod ? await run(keepSizeMethod) : null;
              if (keepSizeMethod && keepSize?.status === 'checks-passed') {
                result = { ...keepSize, framingFallback: { kind: 'keep-size', method: keepSizeMethod } };
              }
            }
          }
        }
      }
    }
    if (!subject) return result;
    const holdReason = lifestyleSource && result.status === 'needs-check' && subject.evidence.refusalReason
      && result.receipt.failures.includes(subject.evidence.refusalReason) ? LIFESTYLE_SOURCE_HOLD : undefined;
    return { ...result, ...(holdReason ? { holdReason } : {}), receipt: { ...result.receipt, subjectAdmission: subject.record } };
  } finally {
    await ownedSessions?.close();
  }
}

/**
 * Subject support for a method run: the agent's matte directory, and the local SAM 3.1 child when the method needs a
 * subject and `~/.config/gimpshop/engine.json` (or GIMPSHOP_ENGINE_SETTINGS) names an installed runtime. The child
 * starts on first use over a local pipe. The on-device object model (off with GIMPSHOP_LOCAL_OBJECT_MODEL=off)
 * also loads on first need. Its only request is the one-time download of the pinned model file.
 */
export async function openCatalogueSubjectSupport(options: {
  readonly method: unknown;
  readonly matteDirectory?: string;
  /**
   * A SAM 3.1 port someone else owns (a Method worker's line to the run's one shared child). It is used in place of
   * starting a runner here; without it the support starts its own child as it always has.
   */
  readonly segmenter?: MethodSamPort;
}): Promise<{ support: CatalogueSubjectSupport; close(): Promise<void> }> {
  const parsed = parseStoredGeneralImageMethodDefinition(options.method);
  let runner: Sam31Runner | null = null;
  if (!options.segmenter && parsed?.schema === 'general-image-method-v6' && methodRequiresSubject(parsed.artifact)) {
    const settings = await readEngineSettings(engineSettingsPath(process.env));
    const python = settings['sam31-python'], checkpoint = settings['sam31-checkpoint'], codeRoot = settings['sam31-code-root'];
    if (python && checkpoint && codeRoot) runner = new Sam31Runner({ python, checkpoint, codeRoot });
  }
  // On by default: it loads only for a photo the classical routes refuse, and its one download carries no photograph.
  const objectModel = process.env.GIMPSHOP_LOCAL_OBJECT_MODEL === 'off' ? null : openLocalObjectModel();
  return {
    support: { ...(options.segmenter ? { segmenter: options.segmenter } : runner ? { segmenter: {
      async segment(request, signal) {
        return { ...await runner!.segment({ ...request, version: SAM31_VERSION }, signal), version: METHOD_SAM_VERSION };
      },
    } satisfies MethodSamPort } : {}), ...(options.matteDirectory ? { matteDirectory: options.matteDirectory } : {}), ...(objectModel ? { objectModel } : {}) },
    close: async () => { objectModel?.close(); await runner?.close(); },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Decoded-source cache
// A Method run decodes each photo up to three times (set scan, caption scan, the photo's own prepare). This cache
// keeps the first `decodeSourceSrgb` result on local disk for the rest of the run, shared by the parent and its
// forked workers, so the later passes read pixels back instead of decoding the JPEG again.
//
// Stored data: decoded photo pixels. They live only in one private directory per parent process under the OS temp
// directory (mode 0700, never under the repo), are never logged, and are removed when the parent exits. A directory
// left by a parent that died is removed at the next start, once its pid is no longer alive.
//
// Every failure is a miss: a missing, torn or corrupted entry, a full cap or any I/O error decodes exactly as before.
// It lives in this file, rather than its own module, so it stays inside the saved-Look digest's listed files.

/** Fork environment variable that hands the parent's cache directory to its workers. */
export const DECODED_SOURCE_CACHE_ENV = 'GIMPSHOP_DECODED_SOURCE_CACHE_DIR';
/** Set to `off` to disable the cache for a process tree. */
export const DECODED_SOURCE_CACHE_SWITCH_ENV = 'GIMPSHOP_DECODED_SOURCE_CACHE';
const DIRECTORY_PREFIX = 'gimpshop-decoded-';
const DEFAULT_CAP_BYTES = 4 * 1024 ** 3;
const FREE_DISK_SHARE = 0.1;
const MAGIC = Buffer.from('GSDSC1\n', 'latin1');
const ENTRY_SUFFIX = '.bin';
/** An entry's mtime set to this marks it as read at least once; its atime then holds the read time. */
const READ_MARK_MTIME = 1;

/** How a call site uses the cache. `consume` is the last decode of a photo in a run: read and remove, never write. */
export type DecodedSourceCacheUse = 'share' | 'consume';

export interface DecodedSourceCache {
  readonly directory: string;
  readonly capBytes: number;
  /** True when this process created the directory and removes it on close. */
  readonly owner: boolean;
  read(key: string, use: DecodedSourceCacheUse): DecodeResult | null;
  write(key: string, source: DecodedSource): boolean;
  close(): void;
}

let decoderIdentity = null as string | null;
/**
 * The colour decoder's identity: the decode and ICC conversion sources, the camera RAW decoder and its pinned binary,
 * plus the runtime. Pixels cached by one build of the decoder are never served to another, even though a cache
 * directory never outlives its process tree.
 */
function colourDecoderIdentity(): string {
  if (decoderIdentity !== null) return decoderIdentity;
  const hash = createHash('sha256').update('decodeSourceSrgb-v1\0').update(process.version);
  for (const name of ['../marketplaceBatch/decode.ts', '../marketplaceBatch/iccConvert.ts', '../marketplaceBatch/sourceGuard.ts', './rawSource.ts', '../../src/lib/image/rawImageDecode.ts']) {
    hash.update('\0').update(readFileSync(fileURLToPath(new URL(name, import.meta.url))));
  }
  hash.update('\0').update(RAW_WASM_SHA256);
  return decoderIdentity = hash.digest('hex');
}

export function decodedSourceKey(bytes: Uint8Array): string {
  return createHash('sha256').update(colourDecoderIdentity()).update('\0').update(bytes).digest('hex');
}

function pidAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; }
}

/** Removes cache directories whose parent process is gone. Only this user's directories, only our prefix. */
export function sweepDeadDecodedSourceCaches(root = tmpdir()): number {
  let removed = 0;
  let names: string[];
  try { names = readdirSync(root); } catch { return 0; }
  const uid = process.getuid?.();
  for (const name of names) {
    const match = /^gimpshop-decoded-(\d+)-[0-9a-f]+$/u.exec(name);
    if (!match) continue;
    const pid = Number(match[1]);
    if (pid === process.pid || pidAlive(pid)) continue;
    const path = join(root, name);
    try {
      const stat = lstatSync(path);
      if (!stat.isDirectory() || (uid !== undefined && stat.uid !== uid)) continue;
      rmSync(path, { recursive: true, force: true });
      removed += 1;
    } catch { /* another process swept it first */ }
  }
  return removed;
}

function defaultCapBytes(directory: string): number {
  try {
    const disk = statfsSync(directory);
    return Math.max(0, Math.min(DEFAULT_CAP_BYTES, Math.floor(disk.bavail * disk.bsize * FREE_DISK_SHARE)));
  } catch { return 0; }
}

type EntryHeader = Omit<DecodedSource, 'rgba'> & { readonly key: string; readonly rgbaBytes: number; readonly rgbaSha256: string };

function primitiveFields(source: DecodedSource): Record<string, string | number | boolean> | null {
  const fields: Record<string, string | number | boolean> = {};
  for (const [name, value] of Object.entries(source)) {
    if (name === 'rgba') continue;
    if (value === undefined) continue;
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') return null;
    if (typeof value === 'number' && !Number.isFinite(value)) return null;
    fields[name] = value;
  }
  return fields;
}

function openCache(directory: string, owner: boolean, capBytes: number): DecodedSourceCache {
  let closed = false;
  const entryPath = (key: string) => join(directory, `${key}${ENTRY_SUFFIX}`);
  const entries = () => readdirSync(directory).filter(name => name.endsWith(ENTRY_SUFFIX)).flatMap(name => {
    try {
      const stat = statSync(join(directory, name));
      return [{ name, size: stat.size, read: stat.mtimeMs === READ_MARK_MTIME, readAt: stat.atimeMs }];
    } catch { return []; }
  });

  /** Frees room for `incoming` bytes by evicting already-read entries, oldest first. Unread entries have a reader ahead. */
  const makeRoom = (incoming: number): boolean => {
    if (incoming > capBytes) return false;
    const present = entries();
    let used = present.reduce((sum, entry) => sum + entry.size, 0);
    if (used + incoming <= capBytes) return true;
    for (const entry of present.filter(item => item.read).sort((a, b) => a.readAt - b.readAt)) {
      try { unlinkSync(join(directory, entry.name)); used -= entry.size; } catch { /* already gone */ }
      if (used + incoming <= capBytes) return true;
    }
    return false;
  };

  return {
    directory, capBytes, owner,
    read(key, use) {
      if (closed) return null;
      const path = entryPath(key);
      let fd = -1;
      try {
        fd = openSync(path, 'r');
        const size = statSync(path).size;
        const prefix = Buffer.alloc(MAGIC.length + 4);
        if (readSync(fd, prefix, 0, prefix.length, 0) !== prefix.length || !prefix.subarray(0, MAGIC.length).equals(MAGIC)) return null;
        const headerBytes = prefix.readUInt32LE(MAGIC.length);
        if (headerBytes <= 0 || headerBytes > 1 << 20 || prefix.length + headerBytes > size) return null;
        const headerBuffer = Buffer.alloc(headerBytes);
        if (readSync(fd, headerBuffer, 0, headerBytes, prefix.length) !== headerBytes) return null;
        const { key: storedKey, rgbaBytes, rgbaSha256, ...fields } = JSON.parse(headerBuffer.toString('utf8')) as EntryHeader;
        if (storedKey !== key || !Number.isSafeInteger(rgbaBytes) || rgbaBytes !== fields.width * fields.height * 4) return null;
        if (prefix.length + headerBytes + rgbaBytes !== size) return null;
        // A fresh buffer the caller owns: nothing else holds a reference to it.
        const rgba = new Uint8Array(rgbaBytes);
        let offset = 0;
        while (offset < rgbaBytes) {
          const got = readSync(fd, rgba, offset, rgbaBytes - offset, prefix.length + headerBytes + offset);
          if (got <= 0) return null;
          offset += got;
        }
        if (createHash('sha256').update(rgba).digest('hex') !== rgbaSha256) return null;
        if (use === 'consume') { try { unlinkSync(path); } catch { /* evicted meanwhile; the pixels are already read */ } }
        else { try { utimesSync(path, new Date(), new Date(READ_MARK_MTIME)); } catch { /* still a hit */ } }
        return { ok: true, source: { ...(fields as Omit<DecodedSource, 'rgba'>), rgba } as DecodedSource };
      } catch { return null; }
      finally { if (fd >= 0) { try { closeSync(fd); } catch { /* nothing to release */ } } }
    },
    write(key, source) {
      if (closed) return false;
      const fields = primitiveFields(source);
      if (!fields) return false;
      const header: EntryHeader = { ...(fields as Omit<DecodedSource, 'rgba'>), key, rgbaBytes: source.rgba.byteLength,
        rgbaSha256: createHash('sha256').update(source.rgba).digest('hex') };
      const headerBuffer = Buffer.from(JSON.stringify(header), 'utf8');
      const prefix = Buffer.alloc(MAGIC.length + 4);
      MAGIC.copy(prefix);
      prefix.writeUInt32LE(headerBuffer.length, MAGIC.length);
      const total = prefix.length + headerBuffer.length + source.rgba.byteLength;
      const temporary = join(directory, `.${key}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`);
      let fd = -1;
      try {
        if (!makeRoom(total)) return false;
        fd = openSync(temporary, 'wx', 0o600);
        for (const part of [prefix, headerBuffer, source.rgba]) {
          let offset = 0;
          while (offset < part.byteLength) offset += writeSync(fd, part, offset, part.byteLength - offset);
        }
        closeSync(fd);
        fd = -1;
        renameSync(temporary, entryPath(key));
        return true;
      } catch {
        if (fd >= 0) { try { closeSync(fd); } catch { /* best effort */ } }
        try { unlinkSync(temporary); } catch { /* never created */ }
        return false;
      }
    },
    close() {
      if (closed) return;
      closed = true;
      if (owner) { try { rmSync(directory, { recursive: true, force: true }); } catch { /* temp cleaner will finish */ } }
    },
  };
}

/** Creates a private cache directory owned by this process. Tests pass a root and a cap. */
export function createDecodedSourceCache(options: { readonly root?: string; readonly capBytes?: number } = {}): DecodedSourceCache | null {
  const root = options.root ?? tmpdir();
  try {
    colourDecoderIdentity();
    sweepDeadDecodedSourceCaches(root);
    const directory = join(root, `${DIRECTORY_PREFIX}${process.pid}-${randomBytes(8).toString('hex')}`);
    mkdirSync(directory, { mode: 0o700 });
    const cache = openCache(directory, true, options.capBytes ?? defaultCapBytes(directory));
    if (cache.capBytes <= 0) { cache.close(); return null; }
    return cache;
  } catch { return null; }
}

/** Joins a parent's cache directory without owning it; the parent removes it. */
export function joinDecodedSourceCache(directory: string, capBytes?: number): DecodedSourceCache | null {
  try {
    colourDecoderIdentity();
    const stat = lstatSync(directory);
    const uid = process.getuid?.();
    if (!stat.isDirectory() || (uid !== undefined && stat.uid !== uid) || (stat.mode & 0o077) !== 0) return null;
    return openCache(directory, false, capBytes ?? defaultCapBytes(directory));
  } catch { return null; }
}

let active = undefined as DecodedSourceCache | null | undefined;
let exitHook = false;

/** Installs a cache for this process (tests), or clears it with null. Returns the previous one. */
export function setDecodedSourceCache(cache: DecodedSourceCache | null | undefined): DecodedSourceCache | null | undefined {
  const previous = active;
  active = cache;
  return previous;
}

/**
 * This process's cache: the parent's directory when forked from a run, else one this process creates on first use
 * and removes at exit. Off under Vitest (tests install one explicitly) and when the switch says `off`.
 */
export function activeDecodedSourceCache(): DecodedSourceCache | null {
  if (active !== undefined) return active;
  if (process.env[DECODED_SOURCE_CACHE_SWITCH_ENV] === 'off' || process.env.VITEST) return active = null;
  const inherited = process.env[DECODED_SOURCE_CACHE_ENV];
  if (inherited) return active = joinDecodedSourceCache(inherited);
  active = createDecodedSourceCache();
  if (active && !exitHook) {
    exitHook = true;
    const cache = active;
    process.once('exit', () => cache.close());
  }
  return active;
}

/** The environment a forked worker needs to share this process's cache; empty when there is none. */
export function decodedSourceCacheForkEnv(): Record<string, string> {
  const cache = activeDecodedSourceCache();
  return cache ? { [DECODED_SOURCE_CACHE_ENV]: cache.directory } : {};
}

export { decodeRawSource } from './rawSource';

/**
 * `decodeSourceSrgb` (a DNG through `decodeRawSource`) through the run's cache. A hit hands back a fresh buffer the caller owns; a miss (or no cache)
 * decodes exactly as before. `consume` marks the photo's last decode in a run: a hit removes the entry and a miss is
 * not stored.
 */
export async function decodeSourceSrgbCached(
  bytes: Uint8Array,
  getBrowserDecoder?: () => Promise<BrowserColorDecoder>,
  use: DecodedSourceCacheUse = 'share',
  cache: DecodedSourceCache | null = activeDecodedSourceCache(),
): Promise<DecodeResult> {
  if (!cache) return decodeSourceSrgbOrRaw(bytes, getBrowserDecoder);
  let key = null as string | null;
  try { key = decodedSourceKey(bytes); } catch { return decodeSourceSrgbOrRaw(bytes, getBrowserDecoder); }
  const hit = cache.read(key, use);
  if (hit) return hit;
  const decoded = await decodeSourceSrgbOrRaw(bytes, getBrowserDecoder);
  if (decoded.ok && use === 'share') cache.write(key, decoded.source);
  return decoded;
}
