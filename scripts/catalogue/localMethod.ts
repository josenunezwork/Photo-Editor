import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { methodErrorDiagnostic } from '@/lib/automation/generalImage/methodInvocation';
import { runLocalMethod, type LocalMethodRunOptions, type LocalMethodCapabilitySessionHandle, type LocalMethodResult, type LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import { openMethodCapabilitySessions } from '@/lib/automation/generalImage/methodCapabilitySessions';
import type { CapabilitySandboxFactory } from '@/lib/automation/generalImage/capability/capabilityProof';
import { parseStoredGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import { smallerLocalMethodCanvas } from '@/lib/automation/generalImage/methodLocalFraming';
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
import { BrowserColorDecoderUnavailableError, type BrowserColorDecoder, type DecodeResult } from '../marketplaceBatch/decode';
import { decodeSourceSrgbCached } from './decodedSourceCache';
import { engineSettingsPath, readEngineSettings } from '../generalImageWorker/engineSettings';
import { Sam31Runner } from '../generalImageWorker/sam31Runner';
import type { LocalObjectModelPorts } from '@/lib/segmentation/localObjectSubject';
import { openLocalObjectModel } from '../marketplaceBatch/localObjectModel';
import { openNodeCapabilitySandbox } from './capabilityNodeSandbox';
import { hasLifestyleSceneEvidence, LIFESTYLE_SOURCE_HOLD } from './lifestyleSource';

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
  const png = PNG.sync.read(bytes);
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

export type CatalogueFramingFallback = 'smaller-frame' | 'keep-size';

/** Marketplaces offer zoom only from 1000 px on the shorter edge, so a release never ships a smaller frame below it. */
export const CATALOGUE_RELEASE_MIN_EDGE = 1000;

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
    const run = (method: unknown) => runLocalMethod(method, methodSource, input.parameters, reportMethodExecutionError, { ...capabilityOptions, sourceOwned: true });
    let result: CatalogueMethodResult = await run(input.method);
    if (input.allowSmaller && parsedMethod?.schema === 'general-image-method-v6' && result.status === 'needs-check'
      && result.receipt.failures.length === 1 && result.receipt.failures[0] === 'source-enlargement-required') {
      const { artifact } = parsedMethod;
      const target = artifact.targetProfile;
      const smaller = smallerLocalMethodCanvas(target, methodSource);
      // Below the release minimum the photo keeps its first-pass hold (there is no keep-size: the source is smaller than the frame).
      const size = smaller && input.catalogueRelease && Math.min(smaller.width, smaller.height) < CATALOGUE_RELEASE_MIN_EDGE ? null : smaller;
      const kind = smaller && !size ? null : size ? 'smaller-frame'
        : methodSource.width >= target.width && methodSource.height >= target.height && result.receipt.keepSizeEligible === true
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
