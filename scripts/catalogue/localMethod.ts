import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { methodErrorDiagnostic } from '@/lib/automation/generalImage/methodInvocation';
import { runLocalMethod, type LocalMethodResult, type LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import { parseStoredGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import {
  admittedMatteConfidence, assessSubjectMatte, consolidateSubjectMatte, localMethodWorkingSource, methodRequiresSubject, resampleAlphaArea,
} from '@/lib/automation/generalImage/methodLocalSubject';
import { resolveMethodSamSubject, type MethodSamPort, type SubjectAdmissionRecord } from '@/lib/automation/generalImage/methodLocalSam';
import { METHOD_SAM_VERSION } from '@/lib/automation/generalImage/methodSamProtocol';
import { SAM31_VERSION } from '@/lib/segmentation/sam31Protocol';
import { isProductSubjectPrompt } from '@/lib/automation/generalImage/methodRecipeProtocol';
import { BrowserColorDecoderUnavailableError, decodeSourceSrgb, type BrowserColorDecoder, type DecodeResult } from '../marketplaceBatch/decode';
import { engineSettingsPath, readEngineSettings } from '../generalImageWorker/engineSettings';
import { Sam31Runner } from '../generalImageWorker/sam31Runner';

export function reportMethodExecutionError(error: unknown): void {
  if (process.env.NODE_ENV === 'development') console.error('Method failed unexpectedly.', methodErrorDiagnostic(error));
}

/** Local matte sources beyond the classical routes. Both stay on this machine and cost nothing. */
export interface CatalogueSubjectSupport {
  /** The installed local SAM 3.1 child, used when the classical cutout needs help. */
  readonly segmenter?: MethodSamPort;
  /** A directory of agent-supplied mattes, each named `<sha256 of the original file bytes>.png`. */
  readonly matteDirectory?: string;
}
export interface CatalogueMethodInput {
  readonly method: unknown;
  readonly bytes: Uint8Array;
  readonly parameters?: Readonly<Record<string, number | boolean | string>>;
  /** Optional reusable colour decoder; otherwise the shared decoder owns its lifetime. */
  readonly colorDecoder?: () => Promise<BrowserColorDecoder>;
  readonly subject?: CatalogueSubjectSupport;
  readonly subjectOverride?: string;
}
type Evidence = NonNullable<LocalMethodSource['evidence']>;
type Source = { width: number; height: number; rgba: Uint8Array };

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
 * SAM 3.1 answer for the method's subject noun, each admitted only by the photograph's own checks. Every outcome is
 * bound to the decoded pixels, and the receipt names the route.
 */
export async function resolveCatalogueSubject(method: unknown, source: Source, originalByteDigest: string, support: CatalogueSubjectSupport, subjectOverride?: string): Promise<{ evidence: Evidence; record: SubjectAdmissionRecord } | null> {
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
  return resolveMethodSamSubject(artifact, source, support.segmenter, { subjectOverride });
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
  const subject = input.subject ? await resolveCatalogueSubject(input.method, source, originalByteDigest, input.subject, input.subjectOverride) : null;
  const result = await runLocalMethod(input.method, { width: source.width, height: source.height, rgba: source.rgba, identity: originalByteDigest,
    revision: originalByteDigest, originalByteDigest, originalByteLength: bytes.byteLength,
    ...(source.colorProfile ? { originalProfile: source.colorProfile } : {}),
    ...(subject ? { evidence: subject.evidence } : {}),
    decoder: source.colorProfile ? 'marketplace-colour-managed-srgb-v1' : 'marketplace-srgb-v1', orientation: source.orientation, profile: 'srgb' }, input.parameters, reportMethodExecutionError);
  // The admission record rides on the receipt; it is extra provenance, not part of the runner result type.
  return subject ? { ...result, receipt: { ...result.receipt, subjectAdmission: subject.record } } as unknown as typeof result : result;
}

/**
 * Subject support for a method run: the agent's matte directory, and the local SAM 3.1 child when the method needs a
 * subject and `~/.config/gimpshop/engine.json` (or GIMPSHOP_ENGINE_SETTINGS) names an installed runtime. The child
 * starts on first use only and runs over a local pipe: no network, no provider, no spend.
 */
export async function openCatalogueSubjectSupport(options: { readonly method: unknown; readonly matteDirectory?: string }): Promise<{ support: CatalogueSubjectSupport; close(): Promise<void> }> {
  const parsed = parseStoredGeneralImageMethodDefinition(options.method);
  let runner: Sam31Runner | null = null;
  if (parsed?.schema === 'general-image-method-v6' && methodRequiresSubject(parsed.artifact)) {
    const settings = await readEngineSettings(engineSettingsPath(process.env));
    const python = settings['sam31-python'], checkpoint = settings['sam31-checkpoint'], codeRoot = settings['sam31-code-root'];
    if (python && checkpoint && codeRoot) runner = new Sam31Runner({ python, checkpoint, codeRoot });
  }
  return {
    support: { ...(runner ? { segmenter: {
      async segment(request, signal) {
        return { ...await runner!.segment({ ...request, version: SAM31_VERSION }, signal), version: METHOD_SAM_VERSION };
      },
    } } : {}), ...(options.matteDirectory ? { matteDirectory: options.matteDirectory } : {}) },
    close: async () => { await runner?.close(); },
  };
}
