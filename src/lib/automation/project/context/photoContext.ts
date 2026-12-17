import { isPhotoScene, normalizeHoldReason, type ContextSize, type PhotoContextV1, type PhotoSceneV1 } from './contextTypes';

/**
 * Plain values the prepare step already has. No pixels: the record is built from numbers, flags and the scene class
 * (two closed values the prepare step measures for a held photo).
 */
export interface PhotoContextInput {
  readonly nativeWidth: number;
  readonly nativeHeight: number;
  readonly targetWidth?: number;
  readonly targetHeight?: number;
  readonly enlargementLimit?: number;
  readonly evidenceRoute?: string;
  readonly refusalReason?: string;
  readonly confidence?: number;
  readonly markEvidence?: boolean;
  readonly faceEvidence?: boolean;
  readonly holdReason?: string;
  readonly scene?: PhotoSceneV1;
}

const MAX_SIDE = 1 << 16;
const ROUTE = /^[a-z0-9][a-z0-9._:-]{0,63}$/;
const side = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0 && v <= MAX_SIDE;
const round3 = (v: number) => Math.round(v * 1000) / 1000;

function size(width: unknown, height: unknown): ContextSize | undefined {
  return side(width) && side(height) ? { width, height } : undefined;
}

/** The photo's context record, or null when its native size is not a valid image size. */
export function buildPhotoContext(input: PhotoContextInput): PhotoContextV1 | null {
  const native = size(input.nativeWidth, input.nativeHeight);
  if (!native) return null;
  const target = size(input.targetWidth, input.targetHeight);
  const limit = typeof input.enlargementLimit === 'number' && Number.isFinite(input.enlargementLimit)
    && input.enlargementLimit > 0 && input.enlargementLimit <= 64 ? round3(input.enlargementLimit) : undefined;
  const requiredScale = target
    ? round3(Math.max(target.width / native.width, target.height / native.height)) : undefined;
  const confidence = typeof input.confidence === 'number' && Number.isFinite(input.confidence)
    ? round3(Math.min(1, Math.max(0, input.confidence))) : undefined;
  const route = typeof input.evidenceRoute === 'string' && ROUTE.test(input.evidenceRoute) ? input.evidenceRoute : undefined;
  return {
    version: 1,
    native,
    ...(target ? { target } : {}),
    ...(limit !== undefined ? { enlargementLimit: limit } : {}),
    ...(requiredScale !== undefined ? { requiredScale } : {}),
    ...(requiredScale !== undefined && limit !== undefined ? { exceedsEnlargementLimit: requiredScale > limit } : {}),
    ...(route ? { evidenceRoute: route } : {}),
    ...(input.refusalReason !== undefined ? { refusalReason: normalizeHoldReason(input.refusalReason) } : {}),
    ...(confidence !== undefined ? { confidence } : {}),
    ...(typeof input.markEvidence === 'boolean' ? { markEvidence: input.markEvidence } : {}),
    ...(typeof input.faceEvidence === 'boolean' ? { faceEvidence: input.faceEvidence } : {}),
    ...(input.holdReason !== undefined ? { holdReason: normalizeHoldReason(input.holdReason) } : {}),
    // Copied as the two closed values only, so no other key on the input reaches the record.
    ...(isPhotoScene(input.scene) ? { scene: { backdrop: input.scene.backdrop, lighting: input.scene.lighting } } : {}),
  };
}
