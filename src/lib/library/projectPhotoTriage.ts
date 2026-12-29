import { countNoun, countText } from '@/lib/shell/copyFormat';
import type { PhotoMeasurements } from './photoMeasurements';
import { hashDistance } from './photoHashDistance';

export type PhotoTriageRequest = { kind: 'best'; count: number; portraits: boolean } | { kind: 'issues' | 'blur-exposure' | 'blur' | 'exposure' | 'dark' | 'bright' | 'duplicates' | 'eyes' };
/** Why a photo was not measured. */
export type PhotoUnmeasured = 'changed' | 'too-slow' | 'not-reached' | 'not-readable' | 'failed';
type UnmeasuredPhoto = Pick<MeasuredProjectPhoto, 'title' | 'unmeasured'>;
export interface MeasuredProjectPhoto { id: string; title: string; evidence: PhotoMeasurements | null; sourceKey?: string; fileKey?: string; unavailable?: string; unmeasured?: PhotoUnmeasured }
export interface PhotoTriagePick { id: string; reason: string; score: number; duplicateOf?: string }
export interface PhotoTriageResult { request: PhotoTriageRequest; photos: readonly PhotoTriagePick[]; summary: string; flag: 'pick' | 'reject'; measured: number; unavailable: number; missed: readonly UnmeasuredPhoto[] }

const ANSWER_WORDS: Partial<Record<PhotoTriageRequest['kind'], string>> = { dark: 'too dark', bright: 'too bright', blur: 'soft', exposure: 'badly exposed' };
const ANSWER_NAMES = 6;
const MISSED_NAMES = 3;
const UNMEASURED_WORDS: Readonly<Record<PhotoUnmeasured, readonly [why: string, next: string]>> = {
  changed: ['changed during the check', 'Check again.'],
  'too-slow': ['took too long', 'Check again.'],
  'not-reached': ['couldn’t be reached', 'Check that the folder or drive is connected, then check again.'],
  failed: ['couldn’t be checked just then', 'Check again.'],
  'not-readable': ['couldn’t be read as a picture', 'Open one to see whether its file is damaged.'],
};
const listInWords = (names: readonly string[]) => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}`;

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
  /** Names the photos left out, and the reason most of them share with its next step. */
  unavailable: (missed: readonly UnmeasuredPhoto[]): string => {
    const count = missed.length, more = count - MISSED_NAMES, names = missed.slice(0, MISSED_NAMES).map(photo => photo.title);
    const said = `${countNoun(count, 'photo')} could not be measured and ${count === 1 ? 'was' : 'were'} excluded: ${more > 0 ? `${names.join(', ')} and ${countText(more)} more` : listInWords(names)}.`;
    const counts = new Map<PhotoUnmeasured, number>();
    for (const { unmeasured } of missed) if (unmeasured) counts.set(unmeasured, (counts.get(unmeasured) ?? 0) + 1);
    const [top] = [...counts].sort((a, b) => b[1] - a[1]);
    if (!top) return said;
    const [why, next] = UNMEASURED_WORDS[top[0]];
    return `${said} ${count === 1 ? 'It' : top[1] === count ? 'They' : 'Most'} ${why}. ${next}`;
  },
  dark: 'Darker than the rest', veryDark: 'Very dark', bright: 'Brighter than the rest',
  soft: 'Possible soft focus', noise: 'Possible noise', cast: 'Possible color cast',
  exposureReason: (e: PhotoMeasurements['exposure']) => `${(e.highlightsClipped * 100).toFixed(1)}% highlights clipped · ${(e.shadowsClipped * 100).toFixed(1)}% shadows clipped`,
  duplicate: (title: string) => `Near-duplicate of ${title}`,
  score: (score: number) => `Quality score ${score.toFixed(1)} / 100`,
  measured: (count: number, total: number) => `Checked ${countNoun(total, 'photo')}; ${count} may need a closer look.`,
  best: (count: number, total: number) => `Picked ${countText(count)} of ${countNoun(total, 'measured photo')}.`,
  empty: 'No photos matched this check.',
  /** Ask's answer in the thread, beside the photos the page then shows. Null for the checks the page alone answers. */
  answer: (kind: PhotoTriageRequest['kind'], names: readonly string[], measured: number, missedPhotos: readonly UnmeasuredPhoto[] = []): string | null => {
    const look = ANSWER_WORDS[kind];
    if (!look) return null;
    const count = names.length, missed = missedPhotos.length ? ` ${PHOTO_TRIAGE_COPY.unavailable(missedPhotos)}` : '';
    if (measured === 0) return `None of these photos could be measured.${missed}`;
    if (count === 0) return `${measured === 1 ? `This photo doesn’t look ${look}.` : `None of these ${countNoun(measured, 'photo')} look ${look}.`}${missed}`;
    const who = count > ANSWER_NAMES ? '' : `: ${listInWords(names)}`;
    return `${count} of ${measured} ${count === 1 ? 'looks' : 'look'} ${look}${who}.${missed}`;
  },
} as const;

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
  const base = { request, flag: request.kind === 'best' ? 'pick' as const : 'reject' as const, measured: measured.length, unavailable: photos.length - measured.length, missed: photos.filter(photo => photo.evidence === null) };
  const missed = base.missed.length ? ` ${PHOTO_TRIAGE_COPY.unavailable(base.missed)}` : '';
  if (request.kind === 'eyes') return { ...base, photos: [], summary: PHOTO_TRIAGE_COPY.eyes };
  if (request.kind === 'dark' || request.kind === 'bright') {
    const outliers = brightnessOutliers(measured, request.kind);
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
    : request.kind === 'best' && request.portraits ? PHOTO_TRIAGE_COPY.portraitLimit.replace(/\.$/u, '') : ''].filter(Boolean).join('; ');
  const first = request.kind === 'best' ? PHOTO_TRIAGE_COPY.best(chosen.length, measured.length) : PHOTO_TRIAGE_COPY.measured(chosen.length, measured.length);
  const summary = `${first.replace(/\.$/u, '')}${coverage ? ` (${coverage})` : ''}.` + (request.kind === 'best' ? ` ${PHOTO_TRIAGE_COPY.ranking}` : '') + missed;
  return { ...base, photos: chosen, summary };
}
