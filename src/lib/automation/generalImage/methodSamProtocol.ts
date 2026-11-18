import { isExactDataRecord } from '@/lib/automation/guards';
import type { Sam31Request, Sam31Response } from '@/lib/segmentation/sam31Protocol';

export const METHOD_SAM_VERSION = 'method-sam-v1' as const;
export const METHOD_SAM_MAX_PIXELS = 4_194_304;
export const METHOD_SAM_MAX_DIMENSION = 8192;
export const METHOD_SAM_MAX_RESPONSE_BYTES = 12 * Math.ceil(METHOD_SAM_MAX_PIXELS / 3) * 4 + 65_536;

type MethodSamVersioned<T> = T extends { version: string } ? Omit<T, 'version'> & { readonly version: typeof METHOD_SAM_VERSION } : never;
export type MethodSamRequest = MethodSamVersioned<Sam31Request>;
export type MethodSamResponse = MethodSamVersioned<Sam31Response>;

/** The browser receives a projection of the native runner's reply bound to the local request. */
export function parseMethodSamResponse(value: unknown, request: MethodSamRequest): MethodSamResponse | null {
  const keys = ['version', 'requestId', 'sourceSha256', 'width', 'height', 'mode', 'masks', 'backend', 'modelId', 'checkpointSha256', 'hasMore', 'detectedCount', 'elapsedMs'];
  const model: Sam31Response['modelId'] = 'sam3.1-multiplex';
  const checkpoint: Sam31Response['checkpointSha256'] = '0567debeec80ba4ac6369540c6c248025283cb3ff2b92827509e57e2b3541cb6';
  if (!isExactDataRecord(value) || Object.keys(value).length !== keys.length || !keys.every(key => Object.hasOwn(value, key))
    || value.version !== METHOD_SAM_VERSION || value.requestId !== request.requestId || value.sourceSha256 !== request.source.sha256
    || value.width !== request.source.width || value.height !== request.source.height || value.mode !== request.mode
    || value.backend !== 'mps' || value.modelId !== model || value.checkpointSha256 !== checkpoint
    || !Array.isArray(value.masks) || typeof value.detectedCount !== 'number' || !Number.isSafeInteger(value.detectedCount)
    || value.detectedCount < value.masks.length || value.hasMore !== (value.detectedCount > value.masks.length)
    || (request.mode === 'text' ? value.masks.length > 12 : value.masks.length < 1 || value.masks.length > 4 || value.hasMore)) return null;
  const scoreKind = request.mode === 'text' ? 'detector-confidence' : 'predicted-iou';
  const pixels = request.source.width * request.source.height;
  if (value.masks.some(mask => !isExactDataRecord(mask) || Object.keys(mask).length !== 3 || mask.scoreKind !== scoreKind
    || typeof mask.score !== 'number' || !Number.isFinite(mask.score) || mask.score < 0 || mask.score > 1
    || typeof mask.alpha8Base64 !== 'string' || mask.alpha8Base64.length !== 4 * Math.ceil(pixels / 3))) return null;
  const elapsed = value.elapsedMs;
  if (!isExactDataRecord(elapsed) || Object.keys(elapsed).length !== 2 || ![elapsed.encode, elapsed.decode]
    .every(v => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 90_000)) return null;
  return value as unknown as MethodSamResponse;
}
