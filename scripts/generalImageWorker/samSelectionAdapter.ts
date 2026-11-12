/**
 * Translates the editor's browser-safe selection protocol (`@/lib/segmentation/samSelectionProtocol`)
 * to the fixed SAM 3.1 runner's interactive mode and back. The browser never sees the native
 * protocol: the build fails if it reaches a browser bundle (`check-segmentation-lazy-boundary`).
 *
 * The selection constants repeat SAM 3.1's identity rather than import it; the assignments below
 * make that a compile-time equality, so a changed checkpoint cannot be reported under the old one.
 * A response that is not an interactive answer to exactly this request is refused (null), never
 * reshaped (ADR 0098).
 */
import { SAM31_CHECKPOINT_SHA256, SAM31_MAX_CANDIDATES, SAM31_MAX_DIMENSION, SAM31_MAX_PIXELS, SAM31_MAX_PROMPTS, SAM31_MAX_WIRE_BYTES, SAM31_MODEL_ID, SAM31_VERSION, type Sam31Request, type Sam31Response, type Sam31Status } from '@/lib/segmentation/sam31Protocol';
import { SAM_SELECTION_CHECKPOINT_SHA256, SAM_SELECTION_MAX_CANDIDATES, SAM_SELECTION_MAX_DIMENSION, SAM_SELECTION_MAX_PIXELS, SAM_SELECTION_MAX_PROMPTS, SAM_SELECTION_MAX_WIRE_BYTES, SAM_SELECTION_MODEL_ID, SAM_SELECTION_VERSION, parseSamSelectionResponse, type SamSelectionRequest, type SamSelectionResponse, type SamSelectionStatus } from '@/lib/segmentation/samSelectionProtocol';

const MODEL_ID: typeof SAM31_MODEL_ID = SAM_SELECTION_MODEL_ID;
const CHECKPOINT_SHA256: typeof SAM31_CHECKPOINT_SHA256 = SAM_SELECTION_CHECKPOINT_SHA256;
if (MODEL_ID !== SAM31_MODEL_ID || CHECKPOINT_SHA256 !== SAM31_CHECKPOINT_SHA256
  || SAM_SELECTION_MAX_PIXELS !== SAM31_MAX_PIXELS || SAM_SELECTION_MAX_DIMENSION !== SAM31_MAX_DIMENSION || SAM_SELECTION_MAX_WIRE_BYTES !== SAM31_MAX_WIRE_BYTES
  || SAM_SELECTION_MAX_PROMPTS !== SAM31_MAX_PROMPTS || SAM_SELECTION_MAX_CANDIDATES !== SAM31_MAX_CANDIDATES) throw new Error('The SAM selection protocol no longer matches the SAM 3.1 runner.');

export function samSelectionToSam31(request: SamSelectionRequest): Sam31Request {
  return { version: SAM31_VERSION, requestId: request.requestId, source: request.source, mode: 'interactive', prompts: request.prompts };
}

export function sam31ToSamSelection(request: SamSelectionRequest, response: Sam31Response): SamSelectionResponse | null {
  if (response.mode !== 'interactive' || response.requestId !== request.requestId || response.sourceSha256 !== request.source.sha256 || response.width !== request.source.width || response.height !== request.source.height) return null;
  return parseSamSelectionResponse({
    version: SAM_SELECTION_VERSION, requestId: response.requestId, sourceSha256: response.sourceSha256, width: response.width, height: response.height,
    modelId: response.modelId, checkpointSha256: response.checkpointSha256, backend: response.backend,
    masks: response.masks.map(mask => ({ alpha8Base64: mask.alpha8Base64, score: mask.score, scoreKind: mask.scoreKind })),
    elapsedMs: { encode: response.elapsedMs.encode, decode: response.elapsedMs.decode },
  });
}

/** A missing or non-interactive runner reports the SAM 3.1 identity as unavailable, never another model. */
export function samSelectionStatus(status: Sam31Status | null): SamSelectionStatus {
  const ready = status?.state === 'ready' && status.backend === 'mps' && status.modelId === SAM31_MODEL_ID && status.checkpointSha256 === SAM31_CHECKPOINT_SHA256 && status.capabilities.includes('interactive');
  return { version: SAM_SELECTION_VERSION, state: ready ? 'ready' : 'unavailable', modelId: SAM_SELECTION_MODEL_ID, checkpointSha256: SAM_SELECTION_CHECKPOINT_SHA256, backend: ready ? 'mps' : null };
}
