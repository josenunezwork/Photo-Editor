import { SAM31_BACKEND, SAM31_CHECKPOINT_SHA256, SAM31_MODEL_ID } from '@/lib/segmentation/localSamIdentity';
import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';
import { configuredSam31Encoder } from '../generalImageWorker/sam31Runner';
import { LOOK_RUN_CODE_DIGEST } from '../methodLocalDigest/runCode';
import type { CatalogueSubjectSupport } from './localMethod';

/** `encoder` is the SAM 3.1 image-encoder runtime this machine would use (absent when SAM is off): masks may differ by a pixel between them. */
export function methodSubjectAdmission(support?: CatalogueSubjectSupport, encoder: () => string = configuredSam31Encoder) {
  const enabled = Boolean(support?.segmenter);
  return {
    localMethodImplementationDigest: LOOK_RUN_CODE_DIGEST,
    sam31: { enabled, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: SAM31_BACKEND, ...(enabled ? { encoder: encoder() } : {}) },
    isNet: { enabled: Boolean(support?.objectModel), modelId: SALIENT_OBJECT_MODEL.id, sha256: SALIENT_OBJECT_MODEL.sha256, url: SALIENT_OBJECT_MODEL.url },
  };
}

export type MethodSubjectAdmission = ReturnType<typeof methodSubjectAdmission>;

export const REQUALIFY_METHOD = 'Try the look on samples again in the current editor, then run with the updated method file in a new --out directory and omit --resume.';
export const STALE_METHOD_FILE = 'This method file was made with an earlier version of the editor. Open it in Make These Consistent to try the look on samples again, save the updated method file, and run in a new --out directory without --resume. For a CLI-authored look without a reference tone, you can also run npm --silent run method -- upgrade --in OLD.look.json --out NEW.look.json --sample PHOTO_DIR, which tries it on those photos first.';

export class MethodSubjectAdmissionError extends Error {
  constructor(readonly changes: readonly string[], implementationChanged = false) {
    const next = implementationChanged ? REQUALIFY_METHOD : 'Start a fresh run with a new --out directory and omit --resume.';
    super(`Cannot continue the method run. ${changes.join('. ')}. ${next}`);
  }
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

export function readMethodSubjectAdmission(bytes: Uint8Array): Record<string, unknown> {
  let saved: unknown;
  try { saved = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new MethodSubjectAdmissionError(['run.json is invalid']); }
  const admission = record(record(saved)?.subjectAdmission);
  if (!admission) throw new MethodSubjectAdmissionError(['run.json has a missing subject-admission binding']);
  return admission;
}

export function assertMethodSubjectAdmission(saved: Record<string, unknown>, current: MethodSubjectAdmission): void {
  const sam = record(saved.sam31), isNet = record(saved.isNet);
  // A SAM-on run.json written before the encoder was bound ran on MPS, the only encoder then.
  const savedEncoder = sam && !('encoder' in sam) && sam.enabled === true ? 'mps' : sam?.encoder;
  const fields: readonly [label: string, saved: unknown, current: string | boolean | undefined][] = [
    ['Local method implementation', saved.localMethodImplementationDigest, current.localMethodImplementationDigest],
    ['SAM 3.1 enabled state', sam?.enabled, current.sam31.enabled],
    ['SAM 3.1 model ID', sam?.modelId, current.sam31.modelId],
    ['SAM 3.1 checkpoint SHA-256', sam?.checkpointSha256, current.sam31.checkpointSha256],
    ['SAM 3.1 backend', sam?.backend, current.sam31.backend],
    ['SAM 3.1 encoder', savedEncoder, current.sam31.encoder],
    ['IS-Net enabled state', isNet?.enabled, current.isNet.enabled],
    ['IS-Net model pin', isNet?.sha256, current.isNet.sha256],
    ['IS-Net model ID', isNet?.modelId, current.isNet.modelId],
    ['IS-Net model URL', isNet?.url, current.isNet.url],
  ];
  const changes = fields.filter(([, before, after]) => before !== after)
    .map(([label, before]) => `${label} ${before === undefined ? 'binding is missing' : 'changed'}`);
  if (changes.length) throw new MethodSubjectAdmissionError(changes, saved.localMethodImplementationDigest !== undefined
    && saved.localMethodImplementationDigest !== current.localMethodImplementationDigest);
}
