/**
 * What is known of a wish with several steps, in one place: what must be true at the end, and for each photo how far it is and what
 * was saved on the way. It is written anew after each stage; a stop, a crash or a second start goes on from it (stages.ts).
 */
import { isRecord } from '@/lib/guards';

import { WORKS, type Point } from './wishPoints';

/** `missed`: tried, and still not true; the person is told why. */
export interface Tick { readonly state: 'open' | 'done' | 'missed'; readonly why?: string }
/** A picture that a stage saved. Its pixels lie beside the record under this name. */
export interface SavedPicture { readonly name: string; readonly width: number; readonly height: number; /** Where it lay in a given photo, in words for whoever goes on from it. */ readonly lay?: string }
export interface StageDone { /** Numbers of the points it was to make. */ readonly points: readonly number[]; readonly program: string; readonly state: 'good' | 'doubtful' | 'failed'; readonly ms: number }
/** Of the files that are worked on together: one photo, or the few of one picture. A set has one of these for each photo. */
export interface PhotoProgress {
  readonly files: readonly string[];
  /** One for each point of the wish. */
  readonly ticks: readonly Tick[];
  /** The last good state: the next stage starts from it. */
  readonly saved: readonly SavedPicture[];
  readonly stages: readonly StageDone[];
}
export interface WishRecord {
  readonly version: 1;
  readonly wish: string;
  readonly points: readonly Point[];
  /** Numbers of points, stage by stage. */
  readonly plan: readonly (readonly number[])[];
  readonly photos: readonly PhotoProgress[];
  /** Paid for pictures so far. */
  readonly usd: number;
}

const isText = (value: unknown): value is string => typeof value === 'string';
const isList = <T>(value: unknown, is: (one: unknown) => one is T): value is T[] => Array.isArray(value) && value.every(is);
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Null for a file that is damaged, of another version, or of another wish: then the work begins anew. */
export function recordIn(text: string, wish: string, files: readonly string[]): WishRecord | null {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return null; }
  if (!isRecord(raw) || raw.version !== 1 || raw.wish !== wish || !isNumber(raw.usd) || !Array.isArray(raw.points) || !Array.isArray(raw.photos) || !isList(raw.plan, (one): one is number[] => isList(one, isNumber))) return null;
  const count = raw.points.length, isPoint = (one: unknown): boolean => isRecord(one) && isText(one.what) && WORKS.some((work) => work === one.work) && isRecord(one.check);
  const isProgress = (one: unknown): boolean => isRecord(one) && isList(one.files, isText) && Array.isArray(one.ticks) && one.ticks.length === count && one.ticks.every((tick) => isRecord(tick) && ['open', 'done', 'missed'].includes(tick.state as string))
    && Array.isArray(one.saved) && one.saved.every((saved) => isRecord(saved) && isText(saved.name) && isNumber(saved.width) && isNumber(saved.height)) && Array.isArray(one.stages) && one.stages.every((stage) => isRecord(stage) && isList(stage.points, isNumber) && isText(stage.program));
  if (!count || !raw.points.every(isPoint) || !raw.photos.every(isProgress) || raw.plan.flat().some((n) => !(n >= 0 && n < count))) return null;
  const record = raw as unknown as WishRecord;
  return record.photos.flatMap((one) => one.files).sort().join('\n') === [...files].sort().join('\n') ? record : null;
}
