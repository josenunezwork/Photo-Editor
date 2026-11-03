/** Shape admission never establishes issuance, live ownership, review truth or permission. */
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import {
  GENERAL_IMAGE_INTERMEDIATE_SCHEMA as SCHEMA, GENERAL_IMAGE_INTERMEDIATE_LIMITS as LIMITS,
  type GeneralImageIntermediateGrant, type GeneralImageIntermediateArtifact, type GeneralImageIntermediateUse,
  type GeneralImageIntermediateReview, type GeneralImageIntermediateConsumption, type GeneralImageIntermediateFinalReceipt,
} from './intermediateArtifactTypes';

function id(value: unknown): value is string { return typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value); }
function digest(value: unknown): value is string { return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value); }
function integer(value: unknown, minimum = 0, maximum = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}
function dimensions(width: number, height: number): boolean { return width * height <= LIMITS.maxPixels; }

export function parseGeneralImageIntermediateGrant(value: unknown): GeneralImageIntermediateGrant | null {
  const v = readExactDataRecord(value, { required: ['version', 'purpose', 'taskId', 'intentEpoch', 'sourceSha256', 'width', 'height', 'auxiliaryEnvelopeSha256', 'finalSupportSha256', 'recipientDigest', 'evidenceSharing', 'expiresAt', 'maxArtifacts', 'maxGenerations', 'maxReviews', 'maxConsumptions', 'maxImageCostMicros', 'maxModelCostMicros'] });
  if (!v || v.version !== SCHEMA || v.purpose !== 'private-image-intermediate' || !id(v.taskId) || !integer(v.intentEpoch)
    || !digest(v.sourceSha256) || !integer(v.width, 1, LIMITS.maxPixels) || !integer(v.height, 1, LIMITS.maxPixels) || !dimensions(v.width, v.height)
    || !digest(v.auxiliaryEnvelopeSha256) || !digest(v.finalSupportSha256) || !digest(v.recipientDigest) || v.evidenceSharing !== true
    || !integer(v.expiresAt, 1) || v.maxArtifacts !== 1 || v.maxGenerations !== 1 || (v.maxReviews !== 1 && v.maxReviews !== 2) || v.maxConsumptions !== 1
    || !integer(v.maxImageCostMicros, 1, LIMITS.maxCostMicros) || !integer(v.maxModelCostMicros, 1, LIMITS.maxCostMicros)) return null;
  return Object.freeze({ version: SCHEMA, purpose: 'private-image-intermediate', taskId: v.taskId, intentEpoch: v.intentEpoch,
    sourceSha256: v.sourceSha256, width: v.width, height: v.height, auxiliaryEnvelopeSha256: v.auxiliaryEnvelopeSha256,
    finalSupportSha256: v.finalSupportSha256, recipientDigest: v.recipientDigest, evidenceSharing: true, expiresAt: v.expiresAt,
    maxArtifacts: 1, maxGenerations: 1, maxReviews: v.maxReviews, maxConsumptions: 1,
    maxImageCostMicros: v.maxImageCostMicros, maxModelCostMicros: v.maxModelCostMicros });
}

export function parseGeneralImageIntermediateArtifact(value: unknown): GeneralImageIntermediateArtifact | null {
  const v = readExactDataRecord(value, { required: ['version', 'artifactId', 'grantDigest', 'taskId', 'intentEpoch', 'sourceSha256', 'pixelDigest', 'synthesisSupportSha256', 'finalSupportSha256', 'width', 'height', 'expiresAt'] });
  if (!v || v.version !== SCHEMA || !id(v.artifactId) || !digest(v.grantDigest) || !id(v.taskId) || !integer(v.intentEpoch)
    || !digest(v.sourceSha256) || !digest(v.pixelDigest) || !digest(v.synthesisSupportSha256) || !digest(v.finalSupportSha256)
    || !integer(v.width, 1, LIMITS.maxPixels) || !integer(v.height, 1, LIMITS.maxPixels) || !dimensions(v.width, v.height) || !integer(v.expiresAt, 1)) return null;
  return Object.freeze({ version: SCHEMA, artifactId: v.artifactId, grantDigest: v.grantDigest, taskId: v.taskId, intentEpoch: v.intentEpoch,
    sourceSha256: v.sourceSha256, pixelDigest: v.pixelDigest, synthesisSupportSha256: v.synthesisSupportSha256,
    finalSupportSha256: v.finalSupportSha256, width: v.width, height: v.height, expiresAt: v.expiresAt });
}

export function parseGeneralImageIntermediateUse(value: unknown): GeneralImageIntermediateUse | null {
  const v = readExactDataRecord(value, { required: ['version', 'artifactId', 'artifactPixelDigest', 'finalSupportSha256', 'requirementsDigest', 'programDigest'] });
  if (!v || v.version !== SCHEMA || !id(v.artifactId) || !digest(v.artifactPixelDigest) || !digest(v.finalSupportSha256) || !digest(v.requirementsDigest) || !digest(v.programDigest)) return null;
  return Object.freeze({ version: SCHEMA, artifactId: v.artifactId, artifactPixelDigest: v.artifactPixelDigest,
    finalSupportSha256: v.finalSupportSha256, requirementsDigest: v.requirementsDigest, programDigest: v.programDigest });
}

export function parseGeneralImageIntermediateReview(value: unknown): GeneralImageIntermediateReview | null {
  const v = readExactDataRecord(value, { required: ['version', 'reviewId', 'grantDigest', 'artifactId', 'useDigest', 'verdict'] });
  if (!v || v.version !== SCHEMA || !id(v.reviewId) || !digest(v.grantDigest) || !id(v.artifactId) || !digest(v.useDigest)
    || (v.verdict !== 'usable' && v.verdict !== 'unusable' && v.verdict !== 'uncertain')) return null;
  return Object.freeze({ version: SCHEMA, reviewId: v.reviewId, grantDigest: v.grantDigest, artifactId: v.artifactId, useDigest: v.useDigest, verdict: v.verdict });
}

export function parseGeneralImageIntermediateConsumption(value: unknown): GeneralImageIntermediateConsumption | null {
  const v = readExactDataRecord(value, { required: ['version', 'artifactId', 'grantDigest', 'reviewId', 'useDigest'] });
  if (!v || v.version !== SCHEMA || !id(v.artifactId) || !digest(v.grantDigest) || !id(v.reviewId) || !digest(v.useDigest)) return null;
  return Object.freeze({ version: SCHEMA, artifactId: v.artifactId, grantDigest: v.grantDigest, reviewId: v.reviewId, useDigest: v.useDigest });
}

export function parseGeneralImageIntermediateFinalReceipt(value: unknown): GeneralImageIntermediateFinalReceipt | null {
  const v = readExactDataRecord(value, { required: ['version', 'artifactId', 'grantDigest', 'reviewId', 'useDigest', 'lineage', 'artifactPixelDigest', 'finalPixelDigest', 'finalSupportSha256', 'programDigest', 'runtimeDigest', 'imageReservationMicros'] });
  if (!v || v.version !== SCHEMA || !id(v.artifactId) || !digest(v.grantDigest) || !id(v.reviewId) || !digest(v.useDigest) || v.lineage !== 'image-derived'
    || !digest(v.artifactPixelDigest) || !digest(v.finalPixelDigest) || !digest(v.finalSupportSha256) || !digest(v.programDigest) || !digest(v.runtimeDigest)
    || !integer(v.imageReservationMicros, 1, LIMITS.maxCostMicros)) return null;
  return Object.freeze({ version: SCHEMA, artifactId: v.artifactId, grantDigest: v.grantDigest, reviewId: v.reviewId, useDigest: v.useDigest,
    lineage: 'image-derived', artifactPixelDigest: v.artifactPixelDigest, finalPixelDigest: v.finalPixelDigest,
    finalSupportSha256: v.finalSupportSha256, programDigest: v.programDigest, runtimeDigest: v.runtimeDigest, imageReservationMicros: v.imageReservationMicros });
}
