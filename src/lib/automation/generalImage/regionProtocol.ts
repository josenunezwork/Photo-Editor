import { generalImageBase64Alphabet } from './base64Shape';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import type { GeneralImageRegionDerivation, GeneralImageRegionDetectionUnion, GeneralImageRegionOperation, GeneralImageRegionPrompt, GeneralImageRegionReference, GeneralImageRegionResource } from './regionTypes';

export const GENERAL_IMAGE_REGION_MAX_TEXT_CHARACTERS = 120;
/** The native text answer shortlist cap, repeated so the browser never imports the native protocol; a test pins the two equal. */
export const GENERAL_IMAGE_REGION_MAX_TEXT_DETECTIONS = 12;
/** The full-set union cap for repeated-part text detections before lattice filtering; pinned to SAM31_MAX_UNION_INSTANCES. */
export const GENERAL_IMAGE_REGION_MAX_UNION_INSTANCES = 128;

const ID = /^[A-Za-z0-9_-]{1,80}$/;
const MODEL_ID = /^[A-Za-z0-9._-]{1,80}$/;
const SHA = /^[a-f0-9]{64}$/;
const REFERENCE_KEYS = ['id', 'taskId', 'intentEpoch', 'sourceAssetId', 'sourceSha256', 'maskSha256', 'width', 'height', 'provenance', 'modelId', 'checkpointSha256', 'version', 'bounds', 'coverage', 'score', 'scoreKind', 'parentIds', 'overlayPreviewId'] as const;
const point = (value: unknown): readonly [number, number] | null => {
  const values = readDenseDataArray(value, 2);
  return values && values.length === 2 && values.every(item => typeof item === 'number' && Number.isFinite(item) && item >= 0 && item <= 1) ? [values[0] as number, values[1] as number] : null;
};
const box = (value: unknown): readonly [readonly [number, number], readonly [number, number]] | null => {
  const values = readDenseDataArray(value, 2);
  if (!values || values.length !== 2) return null;
  const first = point(values[0]); const second = point(values[1]);
  return first && second && first[0] < second[0] && first[1] < second[1] ? [first, second] : null;
};
const points = (value: unknown): readonly (readonly [number, number])[] | null => {
  const values = readDenseDataArray(value, 16); if (!values) return null;
  const parsed = values.map(point); return parsed.some(item => item === null) ? null : parsed as readonly (readonly [number, number])[];
};

/** The same admission as a text prompt: nonblank, at most the native text limit. */
const textValue = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= GENERAL_IMAGE_REGION_MAX_TEXT_CHARACTERS;

/** A `label` needs a box to clip the name's answer to; whether the operation may carry one is the operation parser's call. */
export function parseGeneralImageRegionPrompt(value: unknown): GeneralImageRegionPrompt | null {
  const geometric = readExactDataRecord(value, { required: ['kind', 'foreground', 'background', 'box'], optional: ['label'] });
  if (geometric?.kind === 'geometric') {
    const foreground = points(geometric.foreground); const background = points(geometric.background); const regionBox = geometric.box === null ? null : box(geometric.box);
    const label = geometric.label;
    if (label !== undefined && (!textValue(label) || !regionBox)) return null;
    return foreground && background && foreground.length + background.length <= 16 && (foreground.length > 0 || regionBox) ? { kind: 'geometric', foreground, background, box: regionBox, ...(label === undefined ? {} : { label }) } : null;
  }
  const text = readExactDataRecord(value, { required: ['kind', 'text', 'exemplarBox'] });
  return text?.kind === 'text' && textValue(text.text) && (text.exemplarBox === null || box(text.exemplarBox))
    ? { kind: 'text', text: text.text, exemplarBox: text.exemplarBox === null ? null : box(text.exemplarBox)! }
    : null;
}

export function parseGeneralImageRegionOperation(value: unknown, regionIdPattern = ID): GeneralImageRegionOperation | null {
  const segment = readExactDataRecord(value, { required: ['kind', 'sourceAssetId', 'modelId', 'prompt'] });
  if (segment?.kind === 'segment') {
    const prompt = parseGeneralImageRegionPrompt(segment.prompt);
    return typeof segment.sourceAssetId === 'string' && ID.test(segment.sourceAssetId) && typeof segment.modelId === 'string' && MODEL_ID.test(segment.modelId) && prompt ? { kind: 'segment', sourceAssetId: segment.sourceAssetId, modelId: segment.modelId, prompt } : null;
  }
  const refine = readExactDataRecord(value, { required: ['kind', 'regionId', 'prompt'] });
  if (refine?.kind === 'refine') {
    const prompt = parseGeneralImageRegionPrompt(refine.prompt);
    return typeof refine.regionId === 'string' && regionIdPattern.test(refine.regionId) && prompt?.kind === 'geometric' && prompt.label === undefined ? { kind: 'refine', regionId: refine.regionId, prompt } : null;
  }
  const derive = readExactDataRecord(value, { required: ['kind', 'operation', 'regionIds'], optional: ['radiusPx'] });
  const ids = derive ? readDenseDataArray(derive.regionIds, 12) : null;
  const operation = derive?.operation;
  const valid: readonly GeneralImageRegionDerivation[] = ['union', 'intersect', 'subtract', 'invert', 'dilate', 'erode'];
  if (!derive || derive.kind !== 'derive' || !valid.includes(operation as GeneralImageRegionDerivation) || !ids || ids.length < 1 || ids.some(item => typeof item !== 'string' || !regionIdPattern.test(item)) || new Set(ids).size !== ids.length) return null;
  const radius = derive.radiusPx;
  if (!(radius === undefined || typeof radius === 'number' && Number.isSafeInteger(radius) && radius >= 1 && radius <= 256)) return null;
  if ((operation === 'invert' || operation === 'dilate' || operation === 'erode') && ids.length !== 1) return null;
  if ((operation === 'union' || operation === 'intersect' || operation === 'subtract') && ids.length < 2) return null;
  return { kind: 'derive', operation: operation as GeneralImageRegionDerivation, regionIds: ids as string[], ...(radius === undefined ? {} : { radiusPx: radius as number }) };
}

function byteLength(value: string): number | null {
  if (!generalImageBase64Alphabet(value) || value.length % 4 !== 0) return null;
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
  return value.length / 4 * 3 - padding;
}
/** Optional model-region fields: absent unless true or present, so records written before them still parse. */
const MODEL_OPTIONAL_KEYS = ['unreliable', 'detectionUnion'] as const;
/** Optional fields allowed on both model and derived region records: absent unless true. */
const SHARED_OPTIONAL_KEYS = ['alreadyGrown'] as const;
const ALL_OPTIONAL_KEYS = [...MODEL_OPTIONAL_KEYS, ...SHARED_OPTIONAL_KEYS] as const;
function detectionUnion(value: unknown, width: number, height: number): GeneralImageRegionDetectionUnion | null {
  const raw = readExactDataRecord(value, { required: ['basis', 'instances'], optional: ['detectedCount', 'inferredCount', 'inferredRects'] });
  if (!raw || (raw.basis !== 'name-cross-check' && raw.basis !== 'all-instances') || typeof raw.instances !== 'number' || !Number.isSafeInteger(raw.instances) || raw.instances < 1 || raw.instances > GENERAL_IMAGE_REGION_MAX_UNION_INSTANCES) {
    return null;
  }
  const hasProvenance = raw.detectedCount !== undefined || raw.inferredCount !== undefined || raw.inferredRects !== undefined;
  if (!hasProvenance) return { basis: raw.basis, instances: raw.instances };
  if (
    typeof raw.detectedCount !== 'number' || !Number.isSafeInteger(raw.detectedCount) || raw.detectedCount < 0 || raw.detectedCount > raw.instances
    || typeof raw.inferredCount !== 'number' || !Number.isSafeInteger(raw.inferredCount) || raw.inferredCount < 0 || raw.detectedCount + raw.inferredCount !== raw.instances
  ) {
    return null;
  }
  let inferredRects: readonly { readonly x: number; readonly y: number; readonly width: number; readonly height: number }[] | undefined;
  if (raw.inferredRects !== undefined) {
    const list = readDenseDataArray(raw.inferredRects, GENERAL_IMAGE_REGION_MAX_UNION_INSTANCES);
    if (!list || list.length !== raw.inferredCount) return null;
    const parsed: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }[] = [];
    for (const item of list) {
      const r = readExactDataRecord(item, { required: ['x', 'y', 'width', 'height'] });
      if (
        !r
        || typeof r.x !== 'number' || !Number.isSafeInteger(r.x) || r.x < 0
        || typeof r.y !== 'number' || !Number.isSafeInteger(r.y) || r.y < 0
        || typeof r.width !== 'number' || !Number.isSafeInteger(r.width) || r.width < 1
        || typeof r.height !== 'number' || !Number.isSafeInteger(r.height) || r.height < 1
        || r.x + r.width > width
        || r.y + r.height > height
      ) {
        return null;
      }
      parsed.push(Object.freeze({ x: r.x, y: r.y, width: r.width, height: r.height }));
    }
    inferredRects = Object.freeze(parsed);
  } else if (raw.inferredCount > 0) {
    return null;
  }
  return {
    basis: raw.basis,
    instances: raw.instances,
    detectedCount: raw.detectedCount,
    inferredCount: raw.inferredCount,
    ...(inferredRects ? { inferredRects } : {}),
  };
}
function reference(value: unknown): GeneralImageRegionReference | null {
  const raw = readExactDataRecord(value, { required: REFERENCE_KEYS, optional: ALL_OPTIONAL_KEYS });
  const bounds = raw ? readExactDataRecord(raw.bounds, { required: ['x', 'y', 'width', 'height'] }) : null;
  const parents = raw ? readDenseDataArray(raw.parentIds, 12) : null;
  const width = raw?.width; const height = raw?.height; const version = raw?.version; const intentEpoch = raw?.intentEpoch; const x = bounds?.x; const y = bounds?.y; const boundsWidth = bounds?.width; const boundsHeight = bounds?.height;
  const whole = (number: unknown): number | null => typeof number === 'number' && Number.isSafeInteger(number) ? number : null;
  const parsedWidth = whole(width); const parsedHeight = whole(height); const parsedVersion = whole(version); const parsedEpoch = whole(intentEpoch); const parsedX = whole(x); const parsedY = whole(y); const parsedBoundsWidth = whole(boundsWidth); const parsedBoundsHeight = whole(boundsHeight);
  if (!raw || !bounds || !parents || ![raw.id, raw.taskId, raw.sourceAssetId].every(value => typeof value === 'string' && ID.test(value)) || typeof raw.sourceSha256 !== 'string' || !SHA.test(raw.sourceSha256) || typeof raw.maskSha256 !== 'string' || !SHA.test(raw.maskSha256) || parsedWidth === null || parsedHeight === null || parsedVersion === null || parsedEpoch === null || parsedX === null || parsedY === null || parsedBoundsWidth === null || parsedBoundsHeight === null) return null;
  if (parsedWidth < 1 || parsedHeight < 1 || parsedWidth * parsedHeight > 4_194_304 || parsedVersion < 1 || parsedEpoch < 0 || parsedX < 0 || parsedY < 0 || parsedBoundsWidth < 1 || parsedBoundsHeight < 1 || parsedX + parsedBoundsWidth > parsedWidth || parsedY + parsedBoundsHeight > parsedHeight || typeof raw.coverage !== 'number' || !Number.isFinite(raw.coverage) || raw.coverage < 0 || raw.coverage > 1 || parents.some(value => typeof value !== 'string' || !ID.test(value)) || !(raw.overlayPreviewId === null || typeof raw.overlayPreviewId === 'string' && ID.test(raw.overlayPreviewId))) return null;
  if (!(raw.alreadyGrown === undefined || raw.alreadyGrown === true)) return null;
  const widthNumber = parsedWidth; const heightNumber = parsedHeight; const versionNumber = parsedVersion; const epochNumber = parsedEpoch; const xNumber = parsedX; const yNumber = parsedY; const boundsWidthNumber = parsedBoundsWidth; const boundsHeightNumber = parsedBoundsHeight;
  const base = { id: raw.id as string, taskId: raw.taskId as string, intentEpoch: epochNumber, sourceAssetId: raw.sourceAssetId as string, sourceSha256: raw.sourceSha256 as string, maskSha256: raw.maskSha256 as string, width: widthNumber, height: heightNumber, version: versionNumber, bounds: { x: xNumber, y: yNumber, width: boundsWidthNumber, height: boundsHeightNumber }, coverage: raw.coverage as number, parentIds: parents as string[], overlayPreviewId: raw.overlayPreviewId as string | null, ...(raw.alreadyGrown === true ? { alreadyGrown: true as const } : {}) };
  if (raw.provenance === 'derived') return raw.modelId === 'derived' && raw.checkpointSha256 === null && raw.score === null && raw.scoreKind === null && parents.length > 0 && MODEL_OPTIONAL_KEYS.every(key => raw[key] === undefined) ? { ...base, provenance: 'derived', modelId: 'derived', checkpointSha256: null, score: null, scoreKind: null } : null;
  const union = raw.detectionUnion === undefined ? undefined : detectionUnion(raw.detectionUnion, widthNumber, heightNumber);
  // A union is a set of text detections, so it carries their detector confidence.
  if (union === null || union && raw.scoreKind !== 'detector-confidence' || !(raw.unreliable === undefined || raw.unreliable === true)) return null;
  return raw.provenance === 'model' && typeof raw.modelId === 'string' && MODEL_ID.test(raw.modelId) && typeof raw.checkpointSha256 === 'string' && SHA.test(raw.checkpointSha256) && typeof raw.score === 'number' && Number.isFinite(raw.score) && raw.score >= 0 && raw.score <= 1 && (raw.scoreKind === 'predicted-iou' || raw.scoreKind === 'detector-confidence') ? { ...base, provenance: 'model', modelId: raw.modelId, checkpointSha256: raw.checkpointSha256, score: raw.score, scoreKind: raw.scoreKind, ...(raw.unreliable === true ? { unreliable: true } : {}), ...(union ? { detectionUnion: union } : {}) } : null;
}
export function parseGeneralImageRegionResource(value: unknown): GeneralImageRegionResource | null {
  const raw = readExactDataRecord(value, { required: [...REFERENCE_KEYS, 'alpha8Base64'], optional: ALL_OPTIONAL_KEYS });
  if (!raw) return null;
  const { alpha8Base64, ...metadata } = raw;
  const parsed = reference(metadata);
  return parsed && typeof alpha8Base64 === 'string' && byteLength(alpha8Base64) === parsed.width * parsed.height ? { ...parsed, alpha8Base64 } : null;
}
export function parseGeneralImageRegionReference(value: unknown): GeneralImageRegionReference | null { return reference(value); }
