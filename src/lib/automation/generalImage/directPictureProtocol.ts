import { readExactDataRecord } from '@/lib/automation/core/exactData';
import type { DirectPicturePress, DirectPictureShare } from './directPicture';
import { GENERAL_IMAGE_LIMITS } from './generalImageLimits';
import { parseGeneralImageAsset, parseGeneralImageImageServiceDescriptor } from './protocol';
import type { GeneralImageAsset, GeneralImageImageServiceDescriptor, GeneralImageServiceResult } from './types';

export const DIRECT_PICTURE_VERSION = 'direct-picture-v1' as const;

/**
 * One press, recorded by the engine before the call and used up by it: this task, this photo, these words. It is made in
 * the handler of the press alone; the call itself cannot stand in for it.
 */
export interface DirectPictureYes {
  readonly version: typeof DIRECT_PICTURE_VERSION;
  readonly taskId: string;
  readonly press: DirectPicturePress;
  readonly share: DirectPictureShare;
  /** SHA-256 of the photo's pixels and of the words, as the call will carry them. */
  readonly photoSha256: string;
  readonly wordsSha256: string;
}
export interface DirectPictureYesRecorded {
  readonly version: typeof DIRECT_PICTURE_VERSION;
  readonly taskId: string;
  readonly expiresAt: number;
}

export interface DirectPictureRequest {
  readonly version: typeof DIRECT_PICTURE_VERSION;
  readonly taskId: string;
  readonly assignmentId: string;
  readonly assignmentAllowanceMicros: number;
  readonly assignmentModelAllowanceMicros?: number;
  readonly assignmentTotalAllowanceMicros?: number;
  /** The person's own words, as they typed them. */
  readonly words: string;
  readonly share: DirectPictureShare;
  readonly source: GeneralImageAsset;
  /**
   * Where the picture may change, by alpha on the source's grid. It is applied on this device and never sent; the model is
   * told in words which part of the picture it lies in. Null: anywhere.
   */
  readonly mark: GeneralImageAsset | null;
  /**
   * The mark points at one thing, to take out or to put there, instead of bounding the change (`LaidInMark.points`). In a part
   * of the photo it says both: the thing at its full strength, and faintly around it how far the change may run (`markInPart`).
   */
  readonly markPoints: boolean;
  readonly maxCostMicros: number;
  readonly imageService: GeneralImageImageServiceDescriptor;
}

/**
 * Where on the photo the laid-in part goes. The engine sends back only the rectangle that changed; null for one that does
 * not lie inside the photo.
 */
export function directPicturePlace({ measurements, pixels }: GeneralImageServiceResult, photo: Readonly<{ width: number; height: number }>): Readonly<{ left: number; top: number }> | null {
  const left = measurements?.laidInLeft, top = measurements?.laidInTop;
  return left !== undefined && top !== undefined && Number.isSafeInteger(left) && Number.isSafeInteger(top) && left >= 0 && top >= 0
    && left + pixels.width <= photo.width && top + pixels.height <= photo.height ? { left, top } : null;
}

const id = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(value);
const digest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const micros = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 100_000_000;
const shareOf = (value: unknown): DirectPictureShare | null => (value === 'whole-photo' || value === 'marked-part' ? value : null);

export function parseDirectPictureYes(value: unknown): DirectPictureYes | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'press', 'share', 'photoSha256', 'wordsSha256'] });
  const share = shareOf(v?.share);
  if (!v || !share || v.version !== DIRECT_PICTURE_VERSION || !id(v.taskId) || v.press !== 'send' && v.press !== 'whole-photo-button'
    || !digest(v.photoSha256) || !digest(v.wordsSha256)) return null;
  return Object.freeze({ version: DIRECT_PICTURE_VERSION, taskId: v.taskId, press: v.press, share, photoSha256: v.photoSha256, wordsSha256: v.wordsSha256 });
}

export function parseDirectPictureYesRecorded(value: unknown): DirectPictureYesRecorded | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'expiresAt'] });
  return v?.version === DIRECT_PICTURE_VERSION && id(v.taskId) && typeof v.expiresAt === 'number' && Number.isSafeInteger(v.expiresAt) && v.expiresAt > 0
    ? Object.freeze({ version: DIRECT_PICTURE_VERSION, taskId: v.taskId, expiresAt: v.expiresAt }) : null;
}

export function parseDirectPictureRequest(value: unknown): DirectPictureRequest | null {
  const v = readExactDataRecord(value, {
    required: ['version', 'taskId', 'assignmentId', 'assignmentAllowanceMicros', 'words', 'share', 'source', 'mark', 'markPoints', 'maxCostMicros', 'imageService'],
    optional: ['assignmentModelAllowanceMicros', 'assignmentTotalAllowanceMicros'],
  });
  const share = shareOf(v?.share);
  if (!v || !share || v.version !== DIRECT_PICTURE_VERSION || !id(v.taskId) || !id(v.assignmentId)
    || !micros(v.assignmentAllowanceMicros) || !micros(v.maxCostMicros) || v.maxCostMicros < 1
    || typeof v.words !== 'string' || !v.words.trim() || v.words.length > GENERAL_IMAGE_LIMITS.maxGoalCharacters) return null;
  const model = v.assignmentModelAllowanceMicros, total = v.assignmentTotalAllowanceMicros;
  if ((model === undefined) !== (total === undefined)
    || total !== undefined && (!micros(model) || !micros(total) || model > total || v.assignmentAllowanceMicros > total)) return null;
  const source = parseGeneralImageAsset(v.source);
  const mark = v.mark === null ? null : parseGeneralImageAsset(v.mark);
  const imageService = parseGeneralImageImageServiceDescriptor(v.imageService);
  if (!source || source.role !== 'source' || !imageService || typeof v.markPoints !== 'boolean' || v.markPoints && v.mark === null
    || v.mark !== null && (!mark || mark.role !== 'mask' || mark.width !== source.width || mark.height !== source.height)) return null;
  return Object.freeze({
    version: DIRECT_PICTURE_VERSION, taskId: v.taskId, assignmentId: v.assignmentId, assignmentAllowanceMicros: v.assignmentAllowanceMicros,
    ...(total !== undefined ? { assignmentModelAllowanceMicros: model as number, assignmentTotalAllowanceMicros: total as number } : {}),
    words: v.words, share, source, mark, markPoints: v.markPoints, maxCostMicros: v.maxCostMicros, imageService,
  });
}
