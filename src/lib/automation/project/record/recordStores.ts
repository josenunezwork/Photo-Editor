/**
 * Row shapes and decoders for the four record stores that are not the event record or the evidence store:
 * photo features (a cache), photo latest (an index), run bindings (write-once) and record meta (the install id).
 */
import type { Sha256Hex } from '@/lib/automation/core/digest';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import {
  PHOTO_SCENE_BACKDROPS, PHOTO_SCENE_LIGHTING, type PhotoSceneBackdrop, type PhotoSceneLighting,
} from '@/lib/automation/project/context/contextTypes';
import { decodePhotoLookState, decodeRunLimits, type PhotoLookStateV1, type RunLimitsV1 } from './lookStates';
import { MAX_RECORD_REPLACEMENT_EPOCH } from './photoIdentity';
import {
  RECORD_INSTALL_ID, isProjectKeyParts, isRecordCount, isRecordHash, isRecordText, isRecordTime, isRecordToken, recordDigest,
} from './recordPrimitives';
import {
  MAX_ACTIVE_REMEMBERED_FIXES, confirmsEachRun, decodeRememberedFixAction, decodeRememberedFixScope,
  type RememberedFixActionV1, type RememberedFixScopeV1,
} from './rememberedFix';
import { MAX_APPLIED_FIXES, decodeBasisLook, isAdjustmentOutcome, type KeptIntentV1 } from './resultBasis';

const MAX_SIDE = 100_000;
const isSide = (value: unknown): value is number => isRecordCount(value, MAX_SIDE) && value >= 1;
const isNullableHash = (value: unknown): value is Sha256Hex | null => value === null || isRecordHash(value);
const BACKDROPS: ReadonlySet<string> = new Set(PHOTO_SCENE_BACKDROPS);
const LIGHTING: ReadonlySet<string> = new Set(PHOTO_SCENE_LIGHTING);

// ── photoFeatures: what a photo looks like, measured on this device. A cache; safe to measure again. ──

export interface PhotoFeaturesV1 {
  readonly v: 1;
  readonly projectId: string;
  readonly projectCreatedAt: number;
  readonly refId: string;
  /** `photoMeasurementSourceKey(ref)`. A different key means measure again. */
  readonly sourceKey: string;
  readonly replacementEpoch: number;
  /** Which measuring function wrote this, a token. A different token means measure again. */
  readonly classifier: string;
  readonly backdrop: PhotoSceneBackdrop | null;
  readonly lighting: PhotoSceneLighting | null;
  readonly width: number;
  readonly height: number;
  readonly measuredAt: number;
}

/** Which photos a look covers. All three null means every photo. */
export interface PhotoFeaturePredicateV1 {
  readonly v: 1;
  readonly backdrop: readonly PhotoSceneBackdrop[] | null;
  readonly minSide: number | null;
  readonly maxSide: number | null;
}

export function decodePhotoFeatures(value: unknown): PhotoFeaturesV1 | null {
  const r = readExactDataRecord(value, {
    required: ['v', 'projectId', 'projectCreatedAt', 'refId', 'sourceKey', 'replacementEpoch', 'classifier', 'backdrop', 'lighting', 'width', 'height', 'measuredAt'],
  });
  if (!r || r.v !== 1 || !isProjectKeyParts(r.projectId, r.projectCreatedAt) || !isRecordText(r.refId, 256) || !isRecordText(r.sourceKey)
    || !isRecordCount(r.replacementEpoch, MAX_RECORD_REPLACEMENT_EPOCH) || !isRecordToken(r.classifier)
    || (r.backdrop !== null && (typeof r.backdrop !== 'string' || !BACKDROPS.has(r.backdrop)))
    || (r.lighting !== null && (typeof r.lighting !== 'string' || !LIGHTING.has(r.lighting)))
    || !isSide(r.width) || !isSide(r.height) || !isRecordTime(r.measuredAt)) return null;
  return {
    v: 1, projectId: r.projectId as string, projectCreatedAt: r.projectCreatedAt as number, refId: r.refId, sourceKey: r.sourceKey,
    replacementEpoch: r.replacementEpoch, classifier: r.classifier, backdrop: r.backdrop as PhotoSceneBackdrop | null,
    lighting: r.lighting as PhotoSceneLighting | null, width: r.width, height: r.height, measuredAt: r.measuredAt,
  };
}

export function decodePhotoFeaturePredicate(value: unknown): PhotoFeaturePredicateV1 | null {
  const r = readExactDataRecord(value, { required: ['v', 'backdrop', 'minSide', 'maxSide'] });
  if (!r || r.v !== 1 || (r.minSide !== null && !isSide(r.minSide)) || (r.maxSide !== null && !isSide(r.maxSide))) return null;
  if (typeof r.minSide === 'number' && typeof r.maxSide === 'number' && r.minSide > r.maxSide) return null;
  let backdrop: PhotoSceneBackdrop[] | null = null;
  if (r.backdrop !== null) {
    const list = readDenseDataArray(r.backdrop, PHOTO_SCENE_BACKDROPS.length);
    if (!list || list.length < 1) return null;
    backdrop = [];
    for (const entry of Array.from(list)) {
      if (typeof entry !== 'string' || !BACKDROPS.has(entry) || backdrop.includes(entry as PhotoSceneBackdrop)) return null;
      backdrop.push(entry as PhotoSceneBackdrop);
    }
  }
  return { v: 1, backdrop, minSide: r.minSide as number | null, maxSide: r.maxSide as number | null };
}

/** A non-null backdrop list never matches a photo whose backdrop was not measured. */
export function photoMatchesPredicate(features: Pick<PhotoFeaturesV1, 'backdrop' | 'width' | 'height'>, predicate: PhotoFeaturePredicateV1): boolean {
  if (predicate.backdrop !== null && (features.backdrop === null || !predicate.backdrop.includes(features.backdrop))) return false;
  if (predicate.minSide !== null && Math.min(features.width, features.height) < predicate.minSide) return false;
  if (predicate.maxSide !== null && Math.max(features.width, features.height) > predicate.maxSide) return false;
  return true;
}

// ── photoLatest: the newest state of each photo under each look. An index; it can be rebuilt from the record. ──

export interface PhotoLatestV1 {
  readonly v: 1;
  readonly projectId: string;
  readonly projectCreatedAt: number;
  readonly refId: string;
  readonly lookMethodId: string;
  readonly replacementEpoch: number;
  readonly state: PhotoLookStateV1;
  readonly jobId: string | null;
  readonly ordinal: number | null;
  readonly basisDigest: Sha256Hex | null;
  readonly intentDigest: Sha256Hex | null;
  /** What the kept result was asked to be. Null when nothing is kept. */
  readonly kept: (KeptIntentV1 & { readonly resultId: string; readonly outputDigest: Sha256Hex | null; readonly keptSeq: number }) | null;
  /** The record `seq` this row was last derived from. */
  readonly updatedSeq: number;
  readonly updatedAt: number;
}

function decodeKept(value: unknown): NonNullable<PhotoLatestV1['kept']> | null {
  const r = readExactDataRecord(value, { required: ['look', 'override', 'appliedFixIds', 'resultId', 'outputDigest', 'keptSeq'] });
  if (!r) return null;
  const look = decodeBasisLook(r.look);
  const ids = readDenseDataArray(r.appliedFixIds, MAX_APPLIED_FIXES);
  if (!look || !ids || (r.override !== null && !isAdjustmentOutcome(r.override)) || !isRecordText(r.resultId)
    || !isNullableHash(r.outputDigest) || !isRecordCount(r.keptSeq) || r.keptSeq < 1) return null;
  const appliedFixIds = Array.from(ids);
  if (!appliedFixIds.every(id => isRecordText(id)) || new Set(appliedFixIds).size !== appliedFixIds.length) return null;
  return { look, override: r.override, appliedFixIds: appliedFixIds as string[], resultId: r.resultId, outputDigest: r.outputDigest, keptSeq: r.keptSeq };
}

export function decodePhotoLatest(value: unknown): PhotoLatestV1 | null {
  const r = readExactDataRecord(value, {
    required: ['v', 'projectId', 'projectCreatedAt', 'refId', 'lookMethodId', 'replacementEpoch', 'state', 'jobId', 'ordinal',
      'basisDigest', 'intentDigest', 'kept', 'updatedSeq', 'updatedAt'],
  });
  if (!r || r.v !== 1 || !isProjectKeyParts(r.projectId, r.projectCreatedAt) || !isRecordText(r.refId, 256) || !isRecordText(r.lookMethodId)
    || !isRecordCount(r.replacementEpoch, MAX_RECORD_REPLACEMENT_EPOCH) || (r.jobId !== null && !isRecordText(r.jobId))
    || (r.ordinal !== null && !isRecordCount(r.ordinal)) || !isNullableHash(r.basisDigest) || !isNullableHash(r.intentDigest)
    || !isRecordCount(r.updatedSeq) || !isRecordTime(r.updatedAt)) return null;
  const state = decodePhotoLookState(r.state);
  if (!state) return null;
  const kept = r.kept === null ? null : decodeKept(r.kept);
  if ((r.kept !== null && !kept) || (kept !== null) !== (state.state === 'kept')) return null;
  return {
    v: 1, projectId: r.projectId as string, projectCreatedAt: r.projectCreatedAt as number, refId: r.refId, lookMethodId: r.lookMethodId,
    replacementEpoch: r.replacementEpoch, state, jobId: r.jobId as string | null, ordinal: r.ordinal as number | null,
    basisDigest: r.basisDigest, intentDigest: r.intentDigest, kept, updatedSeq: r.updatedSeq, updatedAt: r.updatedAt,
  };
}

// ── runBindings: what one run was allowed and told to do, fixed when it was submitted. Write-once. ──

export interface RunBoundFixV1 {
  readonly id: string;
  readonly scope: RememberedFixScopeV1;
  readonly action: RememberedFixActionV1;
  readonly actionDigest: Sha256Hex;
  /** For a choice that is confirmed each run: whether the person confirmed it for this run. Always false otherwise. */
  readonly confirmedThisRun: boolean;
}

export interface RunBindingV1 {
  readonly v: 1;
  readonly jobId: string;
  readonly projectId: string;
  readonly projectCreatedAt: number;
  readonly lookMethodId: string;
  readonly lookContentDigest: Sha256Hex;
  readonly limits: RunLimitsV1;
  /** The active remembered choices at submit, sorted by `id`, at most 200. */
  readonly fixes: readonly RunBoundFixV1[];
  /** `recordDigest('fix-set', fixes.map(f => ({ id: f.id, actionDigest: f.actionDigest })))`. */
  readonly fixSetDigest: Sha256Hex;
  readonly scope: PhotoFeaturePredicateV1 | null;
  readonly createdAt: number;
}

function decodeRunBoundFix(value: unknown): RunBoundFixV1 | null {
  const r = readExactDataRecord(value, { required: ['id', 'scope', 'action', 'actionDigest', 'confirmedThisRun'] });
  if (!r || !isRecordText(r.id) || !isRecordHash(r.actionDigest) || typeof r.confirmedThisRun !== 'boolean') return null;
  const scope = decodeRememberedFixScope(r.scope);
  const action = decodeRememberedFixAction(r.action);
  if (!scope || !action || (r.confirmedThisRun && !confirmsEachRun(action))) return null;
  return { id: r.id, scope, action, actionDigest: r.actionDigest, confirmedThisRun: r.confirmedThisRun };
}

export function decodeRunBinding(value: unknown): RunBindingV1 | null {
  const r = readExactDataRecord(value, {
    required: ['v', 'jobId', 'projectId', 'projectCreatedAt', 'lookMethodId', 'lookContentDigest', 'limits', 'fixes', 'fixSetDigest', 'scope', 'createdAt'],
  });
  if (!r || r.v !== 1 || !isRecordText(r.jobId) || !isProjectKeyParts(r.projectId, r.projectCreatedAt) || !isRecordText(r.lookMethodId)
    || !isRecordHash(r.lookContentDigest) || !isRecordHash(r.fixSetDigest) || !isRecordTime(r.createdAt)) return null;
  const limits = decodeRunLimits(r.limits);
  const scope = r.scope === null ? null : decodePhotoFeaturePredicate(r.scope);
  const list = readDenseDataArray(r.fixes, MAX_ACTIVE_REMEMBERED_FIXES);
  if (!limits || (r.scope !== null && !scope) || !list) return null;
  const fixes: RunBoundFixV1[] = [];
  for (const raw of Array.from(list)) {
    const fix = decodeRunBoundFix(raw);
    if (!fix || (fixes.length > 0 && !(fixes[fixes.length - 1]!.id < fix.id))) return null;
    // A run nobody started cannot have been confirmed by anyone.
    if (fix.confirmedThisRun && limits.startedBy !== 'person') return null;
    fixes.push(fix);
  }
  return {
    v: 1, jobId: r.jobId, projectId: r.projectId as string, projectCreatedAt: r.projectCreatedAt as number, lookMethodId: r.lookMethodId,
    lookContentDigest: r.lookContentDigest, limits, fixes, fixSetDigest: r.fixSetDigest, scope, createdAt: r.createdAt,
  };
}

export function fixSetDigestOf(fixes: readonly Pick<RunBoundFixV1, 'id' | 'actionDigest'>[]): Promise<Sha256Hex> {
  return recordDigest('fix-set', fixes.map(f => ({ id: f.id, actionDigest: f.actionDigest })));
}

// ── recordMeta ──

export interface RecordMetaInstallV1 {
  readonly key: 'install';
  readonly v: 1;
  /**
   * 16 random bytes as 32 lower-case hex digits. Made once per browser profile or desktop install, derived from
   * nothing, never sent anywhere; it only tells apart events written on two devices.
   */
  readonly installId: string;
  readonly createdAt: number;
}

export function decodeRecordMetaInstall(value: unknown): RecordMetaInstallV1 | null {
  const r = readExactDataRecord(value, { required: ['key', 'v', 'installId', 'createdAt'] });
  if (!r || r.key !== 'install' || r.v !== 1 || typeof r.installId !== 'string' || !RECORD_INSTALL_ID.test(r.installId) || !isRecordTime(r.createdAt)) return null;
  return { key: 'install', v: 1, installId: r.installId, createdAt: r.createdAt };
}
