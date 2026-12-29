/**
 * Shadow notes from project runs: for each held photo, what the project's history says would happen to it. Kept in
 * localStorage under one key per project and job (keys nothing else writes), capped, and read by nothing that decides
 * output. One key per job means two tabs running different jobs never read-modify-write the same value, so neither can
 * drop the other's notes; a job's own key is written only by the run holding that job's lease.
 * At the job cap the project's oldest job is dropped for the new one, so the notes follow the newest runs; at the note
 * cap a new note is refused. A value that does not read back whole is reported as corrupt and left byte for byte as it
 * is (no write goes over it, and it is never the job dropped). A missing or refusing storage writes nothing.
 * Notes decide no output, so a paused job in another tab may be the one dropped; its next note starts it again as new.
 */
import { storeText } from '@/lib/platform/storedList';
import {
  CONTEXT_HOLD_REASONS, isContextOutcomeKind, isPhotoScene, type ContextHoldReason, type ContextNoteV1,
} from './contextTypes';

/** Notes kept per job; a run records at most one per photo, so this covers the first 500 held photos. */
export const MAX_CONTEXT_NOTES_PER_JOB = 500;
/**
 * Jobs kept per project; a further job's first note drops the least recently written job's key (never written over an
 * earlier job's). Checked when a job writes its first note, so two tabs starting new jobs at the same moment can each
 * pass it (one job over); the reader keeps every job it finds.
 */
export const MAX_CONTEXT_NOTE_JOBS = 5;

const KEY_PREFIX = 'gimpshop.projectContextNotes.v1:';
const JOB_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/;
const HOLD_REASONS: ReadonlySet<string> = new Set(CONTEXT_HOLD_REASONS);
const MAX_SENTENCE = 512;

export interface ContextNotesJobV1 {
  readonly jobId: string;
  readonly updatedAt: number;
  /** One note per ordinal, in ordinal order. */
  readonly notes: readonly ContextNoteV1[];
}

/** The value stored under one job's key. */
interface JobRecord {
  readonly version: 1;
  readonly jobId: string;
  readonly updatedAt: number;
  readonly notes: readonly ContextNoteV1[];
}

/** A project's notes as read: `corrupt` when some job's stored value exists but does not read back whole (that job is left out). */
export interface ContextNotesRead {
  readonly corrupt: boolean;
  readonly jobs: readonly ContextNotesJobV1[];
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'key' | 'length'>;
type WritableStorage = StorageLike & Pick<Storage, 'removeItem'>;
const defaultStorage = (): WritableStorage => globalThis.localStorage;

/** One job's key: the prefix then `[projectId, jobId]` as JSON, so no project or job id can read as another's. */
export const contextNotesKey = (projectId: string, jobId: string) => `${KEY_PREFIX}${JSON.stringify([projectId, jobId])}`;

/** The job ids keyed under a project, in storage order. */
function projectJobIds(local: StorageLike, projectId: string): string[] {
  const prefix = `${KEY_PREFIX}[${JSON.stringify(projectId)},`;
  const ids: string[] = [];
  for (let i = 0; i < local.length; i++) {
    const key = local.key(i);
    if (key === null || !key.startsWith(prefix)) continue;
    let parsed: unknown;
    try { parsed = JSON.parse(key.slice(KEY_PREFIX.length)); } catch { continue; }
    if (Array.isArray(parsed) && parsed.length === 2 && parsed[0] === projectId && typeof parsed[1] === 'string') ids.push(parsed[1]);
  }
  return ids;
}

const count = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

function validNote(value: unknown, jobId: string): value is ContextNoteV1 {
  if (!value || typeof value !== 'object') return false;
  const note = value as Partial<ContextNoteV1>;
  const why = note.why;
  const evidence = why?.evidence;
  return note.jobId === jobId && count(note.ordinal)
    && typeof note.holdReason === 'string' && HOLD_REASONS.has(note.holdReason)
    && (note.wouldApply === 'none' || isContextOutcomeKind(note.wouldApply))
    && !!why && typeof why.sentence === 'string' && why.sentence.length <= MAX_SENTENCE
    && !!evidence && isContextOutcomeKind(evidence.outcome) && HOLD_REASONS.has(evidence.reason as ContextHoldReason)
    && count(evidence.photos) && count(evidence.runs)
    // Optional: absent in every note written before it existed; when present, both values must be closed ones.
    && (note.scene === undefined || isPhotoScene(note.scene));
}

/** One job's stored record, or null when the value is malformed, for another job, duplicated or over the cap. */
function decodeJob(raw: string, jobId: string): ContextNotesJobV1 | null {
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return null; }
  const job = parsed as Partial<JobRecord> | null;
  if (!job || job.version !== 1 || job.jobId !== jobId || !JOB_ID.test(jobId) || !count(job.updatedAt)
    || !Array.isArray(job.notes) || job.notes.length > MAX_CONTEXT_NOTES_PER_JOB) return null;
  const ordinals = new Set<number>();
  for (const note of job.notes as unknown[]) {
    if (!validNote(note, jobId) || ordinals.has(note.ordinal)) return null;
    ordinals.add(note.ordinal);
  }
  const notes = [...(job.notes as ContextNoteV1[])].sort((a, b) => a.ordinal - b.ordinal);
  return { jobId, updatedAt: job.updatedAt, notes };
}

/**
 * The jobs a project's new job pushes out, least recently written first, so that it and the rest fit the job cap; null
 * when the cap can only be met by dropping a corrupt value. Ties go by job id, so every tab picks the same one.
 */
function jobsToDrop(local: StorageLike, projectId: string): string[] | null {
  const ids = projectJobIds(local, projectId);
  const over = ids.length - MAX_CONTEXT_NOTE_JOBS + 1;
  if (over <= 0) return [];
  const readable = ids.flatMap(jobId => {
    const raw = local.getItem(contextNotesKey(projectId, jobId));
    const job = raw === null ? null : decodeJob(raw, jobId);
    return job ? [job] : [];
  }).sort((a, b) => a.updatedAt - b.updatedAt || (a.jobId < b.jobId ? -1 : a.jobId > b.jobId ? 1 : 0));
  return readable.length < over ? null : readable.slice(0, over).map(job => job.jobId);
}

/**
 * Every kept job's notes for a project, most recently written first. A job whose stored value does not read back
 * whole is left out and reported as `corrupt` (its value stays in storage untouched); unavailable storage reads as no notes.
 */
export function readContextNotes(projectId: string, storage: () => StorageLike = defaultStorage): ContextNotesRead {
  let corrupt = false;
  const jobs: ContextNotesJobV1[] = [];
  try {
    const local = storage();
    for (const jobId of projectJobIds(local, projectId)) {
      const raw = local.getItem(contextNotesKey(projectId, jobId));
      if (raw === null) continue;
      const job = decodeJob(raw, jobId);
      if (job) jobs.push(job); else corrupt = true;
    }
  } catch {
    return { corrupt: false, jobs: [] };
  }
  jobs.sort((a, b) => b.updatedAt - a.updatedAt || (a.jobId < b.jobId ? -1 : a.jobId > b.jobId ? 1 : 0));
  return { corrupt, jobs };
}

/**
 * Records one note, replacing an earlier note for the same photo of the same job (a resumed run). A job already at
 * the cap keeps its first notes. A new job in a project already holding the most jobs first drops the least recently
 * written readable job (the offer and why-lines read the newest runs), and is refused when only corrupt values are
 * left to drop. Writes only this job's key and removes only the dropped one. Returns false, writing nothing, when the
 * note is malformed, a cap refuses it, this job's stored value is corrupt, or storage refuses.
 */
export function recordContextNote(projectId: string, note: ContextNoteV1, now: number,
  storage: () => WritableStorage = defaultStorage): boolean {
  if (typeof projectId !== 'string' || projectId.length === 0 || !JOB_ID.test(note?.jobId ?? '')
    || !validNote(note, note.jobId) || !count(now)) return false;
  try {
    const local = storage();
    const key = contextNotesKey(projectId, note.jobId);
    const raw = local.getItem(key);
    const current = raw === null ? null : decodeJob(raw, note.jobId);
    if (raw !== null && !current) return false;
    const existing = current?.notes ?? [];
    const replaced = existing.some(entry => entry.ordinal === note.ordinal);
    if (!replaced && existing.length >= MAX_CONTEXT_NOTES_PER_JOB) return false;
    const notes = replaced
      ? existing.map(entry => (entry.ordinal === note.ordinal ? note : entry))
      : [...existing, note].sort((a, b) => a.ordinal - b.ordinal);
    const next: JobRecord = { version: 1, jobId: note.jobId, updatedAt: Math.max(now, current?.updatedAt ?? 0), notes };
    // Chosen before anything is written, so a refusal leaves storage as it was.
    const dropped = current ? [] : jobsToDrop(local, projectId);
    if (dropped === null) return false;
    if (!storeText(key, JSON.stringify(next), true, local)) return false;
    // The note is saved: a drop that fails leaves one job over the cap (the reader keeps every job), not a refusal.
    for (const jobId of dropped) {
      try { local.removeItem(contextNotesKey(projectId, jobId)); } catch { /* dropped at the next new job */ }
    }
    return true;
  } catch {
    return false;
  }
}
