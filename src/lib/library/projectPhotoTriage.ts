import { countNoun, countText } from '@/lib/shell/copyFormat';
import type { PhotoMeasurements } from './photoMeasurements';
import { hashDistance } from './photoMeasurements';

export type PhotoTriageRequest = { kind: 'best'; count: number; portraits: boolean } | { kind: 'issues' | 'blur-exposure' | 'blur' | 'exposure' | 'duplicates' | 'eyes' };
export interface MeasuredProjectPhoto { id: string; title: string; evidence: PhotoMeasurements | null; sourceKey?: string; fileKey?: string; unavailable?: string }
export interface PhotoTriagePick { id: string; reason: string; score: number; duplicateOf?: string }
export interface PhotoTriageResult { request: PhotoTriageRequest; photos: readonly PhotoTriagePick[]; summary: string; flag: 'pick' | 'reject'; measured: number; unavailable: number }

export const PHOTO_TRIAGE_COPY = {
  title: 'Ask · Photo review', flag: 'Flag these', again: 'Review again', select: 'Select these', clear: 'Clear', undo: 'Undo flags',
  running: (done: number, total: number) => `Checking photos on this device… ${done} of ${total}`,
  failed: 'The photo review could not finish. Try again; no flags changed.',
  flagFailed: 'Nothing was flagged: these photos changed since the review.',
  flagUnread: 'Nothing was flagged: some photos could not be read, or took too long. Check that their folder or drive is connected, then try again.',
  flagUnsaved: 'Nothing was flagged: the flags could not be saved. Try again.',
  photosLeft: 'Nothing was reviewed or flagged: these photos are no longer in this project.',
  flagsSaved: 'Flags saved together.',
  flagsUnchanged: 'These photos already have this flag.',
  noProject: 'Open Ask from a project to compare its photos on this device.',
  eyes: 'Closed-eye detection is not available on this device. I have not guessed from sharpness or flagged any photos.',
  ranking: 'Ranked by 70% relative sharpness and 30% exposure, with a 35-point penalty for extra near-duplicates; this measures technical quality, not expression or composition.',
  facesOnly: 'Portraits are photos with a face detected on this device.',
  faceUnavailable: (count: number) => `Face detection was unavailable for ${countNoun(count, 'photo')}; ${Math.floor(count) === 1 ? 'it was' : 'they were'} excluded from portrait ranking`,
  portraitLimit: 'Portrait detection is unavailable, so this ranks all included photos.',
  unavailable: (count: number) => `${countNoun(count, 'photo')} could not be measured and ${Math.floor(count) === 1 ? 'was' : 'were'} excluded.`,
  soft: 'Possible soft focus', noise: 'Possible noise', cast: 'Possible color cast',
  exposureReason: (e: PhotoMeasurements['exposure']) => `${(e.highlightsClipped * 100).toFixed(1)}% highlights clipped · ${(e.shadowsClipped * 100).toFixed(1)}% shadows clipped`,
  duplicate: (title: string) => `Near-duplicate of ${title}`,
  score: (score: number) => `Quality score ${score.toFixed(1)} / 100`,
  measured: (count: number, total: number) => `Checked ${countNoun(total, 'photo')}; ${count} may need a closer look.`,
  best: (count: number, total: number) => `Picked ${countText(count)} of ${countNoun(total, 'measured photo')}.`,
  empty: 'No photos matched this check.',
} as const;

/** Recognize evidence questions before Ask's single-photo compiler or optional engine routing. */
export function parsePhotoTriageRequest(text: string): PhotoTriageRequest | null {
  const words = text.toLowerCase();
  const question = /\b(?:which|find|flag|show|identify|check|pick|select|group)\b/u.test(words);
  if (question && /\b(?:closed eyes?|eyes? (?:closed|shut)|blinks?|blinking)\b/u.test(words)) return { kind: 'eyes' };
  if ((question || /^duplicates?[.!?]*$/u.test(words.trim())) && /\b(?:duplicates?|near[- ]duplicates?|similar (?:photos|shots))\b/u.test(words)) return { kind: 'duplicates' };
  const best = words.match(/\b(?:best|top)\s+(\d{1,4})\b/u) ?? words.match(/\b(?:pick|choose|select|rank)\s+(\d{1,4})\s+(?:best\s+)?(?:portraits?|photos?|shots?|pictures?)\b/u);
  if (best) return { kind: 'best', count: Math.max(1, Math.min(1000, Number(best[1]))), portraits: /\bportraits?\b/u.test(words) };
  if (/\b(?:best|rank)\b/u.test(words) && /\b(?:photos?|shots?|portraits?|project)\b/u.test(words)) return { kind: 'best', count: 5, portraits: /\bportraits?\b/u.test(words) };
  const blur = /\b(?:blurry|blurred|soft focus|out of focus)\b/u.test(words), exposure = /\b(?:badly exposed|overexposed|underexposed|poorly exposed|exposure issues?)\b/u.test(words);
  if (question && (blur || exposure)) return { kind: blur && exposure ? 'blur-exposure' : blur ? 'blur' : 'exposure' };
  if (/\b(?:flag|find|which|show|check)\b/u.test(words) && /\b(?:need(?:s)? (?:fixing|work|attention)|quality|technical issues?|bad photos?)\b/u.test(words)) return { kind: 'issues' };
  return null;
}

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

export function triageProjectPhotos(photos: readonly MeasuredProjectPhoto[], request: PhotoTriageRequest): PhotoTriageResult {
  const measured = photos.filter((photo): photo is MeasuredProjectPhoto & { evidence: PhotoMeasurements } => photo.evidence !== null);
  const base = { request, flag: request.kind === 'best' ? 'pick' as const : 'reject' as const, measured: measured.length, unavailable: photos.length - measured.length };
  if (request.kind === 'eyes') return { ...base, photos: [], summary: PHOTO_TRIAGE_COPY.eyes };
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
