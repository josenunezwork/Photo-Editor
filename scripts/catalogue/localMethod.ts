import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { methodErrorDiagnostic } from '@/lib/automation/generalImage/methodInvocation';
import { runLocalMethod, type LocalMethodResult, type LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import { parseStoredGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import {
  admittedMatteConfidence, assessSubjectMatte, consolidateSubjectMatte, deriveClassicalSubject, localMethodWorkingSource, resampleAlphaArea,
  SUBJECT_MATTE_ADMISSION, type SubjectMatteMeasures,
} from '@/lib/automation/generalImage/methodLocalSubject';
import { upsampleAlpha8Bilinear } from '@/lib/selection/subjectMattePreparation';
import { BrowserColorDecoderUnavailableError, decodeSourceSrgb, type BrowserColorDecoder, type DecodeResult } from '../marketplaceBatch/decode';
import { segmentPromptedSubject, type SegmenterPorts } from '../marketplaceBatch/segmentation';
import { engineSettingsPath, readEngineSettings } from '../generalImageWorker/engineSettings';
import { Sam31Runner } from '../generalImageWorker/sam31Runner';
import { LOCAL_OBJECT_ROUTE, resolveLocalObjectSubject, type LocalObjectModelPorts } from '@/lib/segmentation/localObjectSubject';
import { openLocalObjectModel } from '../marketplaceBatch/localObjectModel';

export function reportMethodExecutionError(error: unknown): void {
  if (process.env.NODE_ENV === 'development') console.error('Method failed unexpectedly.', methodErrorDiagnostic(error));
}

/** Local matte sources beyond the classical routes. Both stay on this machine and cost nothing. */
export interface CatalogueSubjectSupport {
  /** The local SAM 3.1 child, used only when the method names a subject noun and the classical routes refuse. */
  readonly segmenter?: NonNullable<SegmenterPorts['sam31']>;
  /** A directory of agent-supplied mattes, each named `<sha256 of the original file bytes>.png`. */
  readonly matteDirectory?: string;
  /** The on-device object model, used after the classical routes and any applicable SAM 3.1 attempt. */
  readonly objectModel?: LocalObjectModelPorts;
}
export interface CatalogueMethodInput {
  readonly method: unknown;
  readonly bytes: Uint8Array;
  readonly parameters?: Readonly<Record<string, number | boolean | string>>;
  /** Optional reusable colour decoder; otherwise the shared decoder owns its lifetime. */
  readonly colorDecoder?: () => Promise<BrowserColorDecoder>;
  readonly subject?: CatalogueSubjectSupport;
}
/** How the matte was chosen, for the row receipt. Measures are present when a non-classical matte was assessed. */
export interface SubjectAdmissionRecord {
  readonly route: string;
  readonly classicalReason: string | null;
  readonly attempts: readonly { readonly route: string; readonly reason: string | null; readonly measures?: SubjectMatteMeasures }[];
}
type Evidence = NonNullable<LocalMethodSource['evidence']>;
type Source = { width: number; height: number; rgba: Uint8Array };

/** Detections whose confidence and size rival the best one name a second product, so the prompt did not pick one. */
function rivalDetection(detections: readonly { mask: Uint8Array; score: number }[]): boolean {
  const [top, ...rest] = detections;
  if (!top) return false;
  const area = (m: Uint8Array) => { let n = 0; for (const v of m) if (v >= 128) n++; return n; };
  const topArea = area(top.mask);
  return rest.some(other => {
    if (other.score < top.score * 0.6) return false;
    let both = 0, otherArea = 0;
    for (let i = 0; i < other.mask.length; i++) { const o = other.mask[i]! >= 128; if (o) otherArea++; if (o && top.mask[i]! >= 128) both++; }
    // A part of the top detection (a cap, a label) is the same product.
    return otherArea >= topArea * 0.25 && both / Math.max(1, otherArea) < 0.5;
  });
}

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
 * Chooses the subject evidence for one source. Classical first; when it refuses, an agent-supplied matte or the local
 * SAM 3.1 answer for the method's subject noun, followed by IS-Net on eligible refusals. Every answer passes
 * independent photograph checks and is bound to the decoded pixels. The receipt names the route.
 */
export async function resolveCatalogueSubject(method: unknown, source: Source, originalByteDigest: string, support: CatalogueSubjectSupport): Promise<{ evidence: Evidence; record: SubjectAdmissionRecord } | null> {
  const parsed = parseStoredGeneralImageMethodDefinition(method);
  if (!parsed || parsed.schema !== 'general-image-method-v6') return null;
  const artifact = parsed.artifact;
  const requiresSubject = artifact.helpers.some(h => h.op !== 'measure-source' && h.op !== 'reference-tone') || artifact.checks.some(c => c.scope === 'subject' || c.scope === 'background');
  if (!requiresSubject) return null;
  const bound = { width: source.width, height: source.height, pixelDigest: await sha256Bytes(source.rgba) };
  const attempts: SubjectAdmissionRecord['attempts'][number][] = [];
  const refuse = (route: string, reason: string, classicalReason: string | null) => ({ evidence: { ...bound, refusalReason: reason, route }, record: { route, classicalReason, attempts } });

  if (support.matteDirectory) {
    const supplied = await suppliedMatte(support.matteDirectory, originalByteDigest, source.width, source.height);
    if (supplied === 'wrong-size') return refuse('supplied-matte', 'supplied-matte-size-mismatch', null);
    if (supplied) {
      const working = localMethodWorkingSource(source);
      const small = resampleAlphaArea(supplied, source.width, source.height, working.width, working.height);
      const { pieces } = consolidateSubjectMatte(small, working.width, working.height);
      const { measures, reason } = assessSubjectMatte(working, small, { pieces });
      attempts.push({ route: 'supplied-matte', reason, measures });
      // A supplied matte is the agent's explicit answer: when it fails, the row stops rather than quietly using another.
      if (reason) return refuse('supplied-matte', 'supplied-matte: ' + reason, null);
      return { evidence: { ...bound, alpha: supplied, confidence: admittedMatteConfidence(measures), route: 'supplied-matte' }, record: { route: 'supplied-matte', classicalReason: null, attempts } };
    }
  }

  const anchorClipped = artifact.helpers.find(h => h.op === 'frame-subject')?.edgeClipped === 'anchor-flush';
  const classical = deriveClassicalSubject(source, anchorClipped);
  const { evidence: found } = classical;
  if (!found.reason && found.alpha) return { evidence: { ...bound, alpha: found.alpha, confidence: found.confidence, route: found.route }, record: { route: found.route, classicalReason: null, attempts } };
  const classicalReason = found.reason ?? 'no-subject';
  if (anchorClipped && classicalReason === 'more-than-one-product') return refuse(found.route, classicalReason, classicalReason);
  const noun = artifact.subjectPrompt;
  const tryObject = async (route: string, samReason?: string) => {
    const priorReason = samReason ? classicalReason + '; ' + samReason : classicalReason;
    if (support.objectModel) {
      const outcome = await resolveLocalObjectSubject(source, classical, support.objectModel);
      if (outcome) {
        attempts.push(outcome.attempt);
        if (outcome.status === 'admitted') return { evidence: { ...bound, alpha: outcome.alpha, confidence: outcome.confidence, route: LOCAL_OBJECT_ROUTE }, record: { route: LOCAL_OBJECT_ROUTE, classicalReason, attempts } };
        return refuse(LOCAL_OBJECT_ROUTE, priorReason + '; ' + outcome.reason, classicalReason);
      }
    }
    return refuse(route, priorReason, classicalReason);
  };
  if (classical.hasAlpha || !noun || !support.segmenter) return tryObject(found.route);

  let masks: Awaited<ReturnType<typeof segmentPromptedSubject>>;
  try { masks = await segmentPromptedSubject(source, noun, support.segmenter, AbortSignal.timeout(180_000)); }
  catch {
    attempts.push({ route: 'sam31-text', reason: 'local-segmenter-unavailable' });
    return tryObject(found.route, 'local-segmenter-unavailable');
  }
  if (!masks.detections.length) {
    attempts.push({ route: 'sam31-text', reason: 'subject-prompt-not-found' });
    return tryObject('sam31-text', 'subject-prompt-not-found');
  }
  if (rivalDetection(masks.detections)) {
    attempts.push({ route: 'sam31-text', reason: 'more-than-one-product' });
    return refuse('sam31-text', classicalReason + '; more-than-one-product', classicalReason);
  }

  const { working } = classical;
  const toWorking = (mask: Uint8Array) => resampleAlphaArea(mask, masks.width, masks.height, working.width, working.height);
  const excluded = masks.excluded.map(toWorking);
  const candidates = [...(masks.refined ? [{ route: 'sam31-box', kind: 'box' as const, ...masks.refined }] : []), { route: 'sam31-text', kind: 'text' as const, ...masks.detections[0]! }];
  for (const candidate of candidates) {
    const consolidated = consolidateSubjectMatte(candidate.mask, masks.width, masks.height);
    const coarse = toWorking(consolidated.mask);
    const anchoring = anchorClipped && classicalReason === 'cropped-at-source-frame';
    const admission = { pieces: consolidated.pieces, classical: classical.workingAlpha, excluded,
      modelScore: { kind: candidate.kind, value: candidate.score }, anchorClipped: anchoring };
    const { measures, reason } = assessSubjectMatte(working, coarse, admission);
    attempts.push({ route: candidate.route, reason, measures });
    if (reason) continue;
    if (anchoring && classical.workingAlpha && measures.frameContact > 0.01) {
      // Box masks can shave off a clasp or retreat from a cut edge. Restore source-supported parts only when both mattes describe the same product.
      const contour = classical.workingAlpha;
      let intersection = 0, union = 0;
      for (let i = 0; i < coarse.length; i++) {
        const a = coarse[i]! >= 128, b = contour[i]! >= 128;
        if (a && b) intersection++;
        if (a || b) union++;
      }
      if (intersection >= union * 0.95) {
        const joined = Uint8Array.from(coarse, (value, i) => Math.max(value, contour[i]!));
        const { pieces } = consolidateSubjectMatte(joined, working.width, working.height);
        const checked = assessSubjectMatte(working, joined, { ...admission, pieces });
        const route = `${candidate.route}+source-contour`;
        attempts.push({ route, ...checked });
        if (!checked.reason && checked.measures.excludedOverlap === 0) {
          const alpha = upsampleAlpha8Bilinear(joined, working.width, working.height, source.width, source.height);
          return { evidence: { ...bound, alpha, confidence: admittedMatteConfidence(checked.measures), route }, record: { route, classicalReason, attempts } };
        }
      }
    }
    const alpha = upsampleAlpha8Bilinear(consolidated.mask, masks.width, masks.height, source.width, source.height);
    return { evidence: { ...bound, alpha, confidence: admittedMatteConfidence(measures), route: candidate.route }, record: { route: candidate.route, classicalReason, attempts } };
  }
  // An object-only model cannot overturn SAM's person or animal evidence.
  const excludedSubject = attempts.find(attempt => (attempt.measures?.excludedOverlap ?? 0) > SUBJECT_MATTE_ADMISSION.maximumExcludedOverlap);
  if (excludedSubject) return refuse(excludedSubject.route, classicalReason + '; person-or-animal', classicalReason);
  const last = attempts.at(-1)!;
  return tryObject(last.route, last.reason!);
}

/** Detached candidates only. Delivery and native project serialization belong to the explicit CLI destination path. */
export async function prepareCatalogueMethod(input: CatalogueMethodInput): Promise<LocalMethodResult | {
  readonly status: 'needs-check'; readonly receipt: { readonly originalByteDigest: string; readonly failures: readonly string[] };
}> {
  const bytes = input.bytes.slice();
  const originalByteDigest = createHash('sha256').update(bytes).digest('hex');
  let decoded: DecodeResult;
  try { decoded = await decodeSourceSrgb(bytes, input.colorDecoder); }
  catch (error) {
    if (!(error instanceof BrowserColorDecoderUnavailableError)) throw error;
    return { status: 'needs-check', receipt: { originalByteDigest, failures: ['colour-managed-intake-unavailable'] } };
  }
  if (!decoded.ok) return { status: 'needs-check', receipt: { originalByteDigest, failures: [decoded.reason] } };
  const { source } = decoded;
  const subject = input.subject ? await resolveCatalogueSubject(input.method, source, originalByteDigest, input.subject) : null;
  const result = await runLocalMethod(input.method, { width: source.width, height: source.height, rgba: source.rgba, identity: originalByteDigest,
    revision: originalByteDigest, originalByteDigest, originalByteLength: bytes.byteLength,
    ...(source.colorProfile ? { originalProfile: source.colorProfile } : {}),
    ...(subject ? { evidence: subject.evidence } : {}),
    decoder: source.colorProfile ? 'marketplace-colour-managed-srgb-v1' : 'marketplace-srgb-v1', orientation: source.orientation, profile: 'srgb' }, input.parameters, reportMethodExecutionError);
  // The admission record rides on the receipt; it is extra provenance, not part of the runner result type.
  return subject ? { ...result, receipt: { ...result.receipt, subjectAdmission: subject.record } } as unknown as typeof result : result;
}

/**
 * Subject support for a method run: the agent's matte directory, and the local SAM 3.1 child when the method names a
 * subject noun and `~/.config/gimpshop/engine.json` (or GIMPSHOP_ENGINE_SETTINGS) names an installed runtime. The child
 * starts on first use only and runs over a local pipe: no network, no provider, no spend. The on-device object model
 * (off with GIMPSHOP_LOCAL_OBJECT_MODEL=off) also loads on first need; its only request is the one-time download of
 * the pinned model file into ~/.cache/gimpshop/models/, and inference stays on this machine.
 */
export async function openCatalogueSubjectSupport(options: { readonly method: unknown; readonly matteDirectory?: string }): Promise<{ support: CatalogueSubjectSupport; close(): Promise<void> }> {
  const parsed = parseStoredGeneralImageMethodDefinition(options.method);
  const noun = parsed?.schema === 'general-image-method-v6' ? parsed.artifact.subjectPrompt : undefined;
  let runner: Sam31Runner | null = null;
  if (noun) {
    const settings = await readEngineSettings(engineSettingsPath(process.env));
    const python = settings['sam31-python'], checkpoint = settings['sam31-checkpoint'], codeRoot = settings['sam31-code-root'];
    if (python && checkpoint && codeRoot) runner = new Sam31Runner({ python, checkpoint, codeRoot });
  }
  // On by default: it loads only for a photo the classical routes refuse, and its one download carries no photograph.
  const objectModel = process.env.GIMPSHOP_LOCAL_OBJECT_MODEL === 'off' ? null : openLocalObjectModel();
  return {
    support: { ...(runner ? { segmenter: runner } : {}), ...(options.matteDirectory ? { matteDirectory: options.matteDirectory } : {}), ...(objectModel ? { objectModel } : {}) },
    close: async () => { objectModel?.close(); await runner?.close(); },
  };
}
