/** Finds the photos `PHOTO_TRIAGE_COPY` speaks of. Apart from the words, which the project screens show before anything is measured. */
import type { PhotoMeasurements } from './photoMeasurements';
import { hashDistance } from './photoHashDistance';
import { PHOTO_TRIAGE_COPY, type MeasuredProjectPhoto, type PhotoTriagePick, type PhotoTriageRequest, type PhotoTriageResult } from './projectPhotoTriage';

function sameScene(a: PhotoMeasurements, b: PhotoMeasurements): boolean {
  return a.sharpness > 2 && b.sharpness > 2 && hashDistance(a.hash, b.hash) <= 6
    && Math.abs(a.exposure.mean - b.exposure.mean) < 0.08
    && Math.abs(a.width / a.height - b.width / b.height) < 0.04;
}

function exposureEvidence(evidence: PhotoMeasurements) {
  const exposure = evidence.subject?.exposure ?? evidence.exposure;
  // A clipped plain background is not evidence that the subject is badly exposed.
  const highlights = evidence.subject?.exposure || exposure.mean > 0.8 ? exposure.highlightsClipped : 0;
  const shadows = evidence.subject?.exposure || exposure.mean < 0.12 ? exposure.shadowsClipped : 0;
  return { exposure, highlights, shadows };
}

/** How far from the set's middle a photo must be to stand out, and the limits past which it is never "too dark" or "too bright" (0 to 1). */
const STANDS_OUT = 0.12, NEVER_DARK_ABOVE = 0.5, VERY_DARK = 0.22, NEVER_BRIGHT_BELOW = 0.7;

/**
 * The photos that read as too dark or too bright beside the others, the furthest out first. Read from the whole frame,
 * backdrop included, never from the product alone: a navy mug on a well-lit sweep is not a dark photo. Mean and median
 * must agree, so neither a large dark product nor a bright spot decides it.
 */
function brightnessOutliers(photos: readonly (MeasuredProjectPhoto & { evidence: PhotoMeasurements })[], kind: 'dark' | 'bright'): PhotoTriagePick[] {
  const read = photos.map(photo => ({ id: photo.id, value: (kind === 'dark' ? Math.max : Math.min)(photo.evidence.exposure.mean, photo.evidence.exposure.median) }));
  const middle = read.map(photo => photo.value).sort((a, b) => a - b)[Math.floor(read.length / 2)] ?? 0;
  return read.flatMap(({ id, value }): PhotoTriagePick[] => {
    if (kind === 'dark') {
      if (value < VERY_DARK) return [{ id, reason: PHOTO_TRIAGE_COPY.veryDark, score: 1 - value }];
      return value < NEVER_DARK_ABOVE && middle - value >= STANDS_OUT ? [{ id, reason: PHOTO_TRIAGE_COPY.dark, score: middle - value }] : [];
    }
    return value > NEVER_BRIGHT_BELOW && value - middle >= STANDS_OUT ? [{ id, reason: PHOTO_TRIAGE_COPY.bright, score: value - middle }] : [];
  }).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
}

export function triageProjectPhotos(photos: readonly MeasuredProjectPhoto[], request: PhotoTriageRequest): PhotoTriageResult {
  const measured = photos.filter((photo): photo is MeasuredProjectPhoto & { evidence: PhotoMeasurements } => photo.evidence !== null);
  const base = { request, flag: request.kind === 'best' ? 'pick' as const : 'reject' as const, measured: measured.length, unavailable: photos.length - measured.length };
  if (request.kind === 'eyes') return { ...base, photos: [], summary: PHOTO_TRIAGE_COPY.eyes };
  if (request.kind === 'dark' || request.kind === 'bright') {
    const outliers = brightnessOutliers(measured, request.kind);
    const missed = base.unavailable ? ` ${PHOTO_TRIAGE_COPY.unavailable(base.unavailable)}` : '';
    return { ...base, photos: outliers, summary: `${PHOTO_TRIAGE_COPY.measured(outliers.length, measured.length)}${missed}` };
  }
  const restrictPortraits = request.kind === 'best' && request.portraits && measured.some(photo => typeof photo.evidence.faceDetected === 'boolean');
  const candidates = measured.filter(photo => !restrictPortraits || photo.evidence.faceDetected === true);
  const maxSharpness = Math.max(1, ...candidates.map(photo => photo.evidence.sharpness));
  const scored = candidates.map(photo => {
    const e = photo.evidence;
    const { exposure: measuredExposure, highlights, shadows } = exposureEvidence(e);
    const exposure = Math.max(0, 1 - 2 * (shadows + highlights) - Math.max(0, Math.abs(measuredExposure.mean - 0.5) - 0.25));
    return { ...photo, score: 70 * Math.log1p(e.sharpness) / Math.log1p(maxSharpness) + 30 * exposure };
  }).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  const representatives: typeof scored = [], duplicates = new Map<string, typeof scored[number]>();
  for (const photo of scored) {
    const representative = representatives.find(other => sameScene(photo.evidence, other.evidence));
    if (representative) duplicates.set(photo.id, representative); else representatives.push(photo);
  }
  const picks: PhotoTriagePick[] = [];
  for (const photo of scored) {
    const e = photo.evidence, duplicate = duplicates.get(photo.id);
    const soft = e.sharpness < 45;
    const { exposure, highlights, shadows } = exposureEvidence(e);
    const exposed = highlights > 0.03 || shadows > 0.15 || exposure.mean < 0.12 || exposure.mean > 0.9;
    const score = Math.max(0, photo.score - (duplicate ? 35 : 0));
    const reasons = [soft ? PHOTO_TRIAGE_COPY.soft : null, exposed ? PHOTO_TRIAGE_COPY.exposureReason(exposure) : null,
      duplicate ? PHOTO_TRIAGE_COPY.duplicate(duplicate.title) : null].filter(Boolean);
    const include = request.kind === 'best' || request.kind === 'duplicates' && duplicate || request.kind === 'blur' && soft
      || request.kind === 'exposure' && exposed || request.kind === 'blur-exposure' && (soft || exposed) || request.kind === 'issues' && (soft || exposed || duplicate || e.noise > 5 || e.colourCast.strength > 0.07);
    if (e.noise > 5 && request.kind === 'issues') reasons.push(PHOTO_TRIAGE_COPY.noise);
    if (e.colourCast.strength > 0.07 && request.kind === 'issues') reasons.push(PHOTO_TRIAGE_COPY.cast);
    if (include) picks.push({ id: photo.id, score, reason: request.kind === 'best' ? [PHOTO_TRIAGE_COPY.score(score), ...reasons].join(' · ') : reasons.join(' · '), ...(duplicate ? { duplicateOf: duplicate.id } : {}) });
  }
  picks.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  const chosen = request.kind === 'best' ? picks.slice(0, request.count) : picks;
  const unknownFaces = restrictPortraits ? measured.filter(photo => typeof photo.evidence.faceDetected !== 'boolean').length : 0;
  const coverage = [unknownFaces ? PHOTO_TRIAGE_COPY.faceUnavailable(unknownFaces) : '', restrictPortraits ? PHOTO_TRIAGE_COPY.facesOnly.replace(/\.$/u, '')
    : request.kind === 'best' && request.portraits ? PHOTO_TRIAGE_COPY.portraitLimit.replace(/\.$/u, '') : '',
    base.unavailable ? PHOTO_TRIAGE_COPY.unavailable(base.unavailable).replace(/\.$/u, '') : ''].filter(Boolean).join('; ');
  const first = request.kind === 'best' ? PHOTO_TRIAGE_COPY.best(chosen.length, measured.length) : PHOTO_TRIAGE_COPY.measured(chosen.length, measured.length);
  const summary = `${first.replace(/\.$/u, '')}${coverage ? ` (${coverage})` : ''}.` + (request.kind === 'best' ? ` ${PHOTO_TRIAGE_COPY.ranking}` : '');
  return { ...base, photos: chosen, summary };
}
