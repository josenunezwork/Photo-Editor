import { countNoun, countText } from '@/lib/shell/copyFormat';
import type { PhotoMeasurements } from './photoMeasurements';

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
