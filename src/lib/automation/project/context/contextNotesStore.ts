/**
 * Shadow notes from project runs: for each held photo, what the project's history says would happen to it. Kept per
 * project and job in localStorage under a key nothing else writes, capped, and read by nothing that decides output.
 * Nothing stored is ever dropped: at a cap a new note or job is refused, and a value that does not read back whole is
 * reported as corrupt and left byte for byte as it is (no write goes over it). A missing or refusing storage writes nothing.
 */
import {
  CONTEXT_HOLD_REASONS, isContextOutcomeKind, type ContextHoldReason, type ContextNoteV1,
} from './contextTypes';

/** Notes kept per job; a run records at most one per photo, so this covers the first 500 held photos. */
export const MAX_CONTEXT_NOTES_PER_JOB = 500;
/** Jobs kept per project; a further job's notes are refused, never written over an earlier job's. */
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

interface Envelope {
  readonly version: 1;
  readonly jobs: readonly ContextNotesJobV1[];
}

/** A project's notes as read: `corrupt` when the stored value exists but does not read back whole (jobs is then `[]`). */
export interface ContextNotesRead {
  readonly corrupt: boolean;
  readonly jobs: readonly ContextNotesJobV1[];
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;
const defaultStorage = (): StorageLike => globalThis.localStorage;

export const contextNotesKey = (projectId: string) => `${KEY_PREFIX}${projectId}`;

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
    && count(evidence.photos) && count(evidence.runs);
}

/** The stored envelope, or null when the value is present but anything in it is malformed, duplicated or over a cap. */
function decode(raw: string | null): Envelope | null {
  if (raw === null) return { version: 1, jobs: [] };
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return null; }
  const envelope = parsed as { version?: unknown; jobs?: unknown } | null;
  if (!envelope || envelope.version !== 1 || !Array.isArray(envelope.jobs) || envelope.jobs.length > MAX_CONTEXT_NOTE_JOBS) return null;
  const jobs: ContextNotesJobV1[] = [];
  const seen = new Set<string>();
  for (const entry of envelope.jobs as unknown[]) {
    const job = entry as Partial<ContextNotesJobV1> | null;
    if (!job || typeof job.jobId !== 'string' || !JOB_ID.test(job.jobId) || seen.has(job.jobId)
      || !count(job.updatedAt) || !Array.isArray(job.notes) || job.notes.length > MAX_CONTEXT_NOTES_PER_JOB) return null;
    seen.add(job.jobId);
    const ordinals = new Set<number>();
    for (const note of job.notes as unknown[]) {
      if (!validNote(note, job.jobId) || ordinals.has(note.ordinal)) return null;
      ordinals.add(note.ordinal);
    }
    const notes = [...(job.notes as ContextNoteV1[])].sort((a, b) => a.ordinal - b.ordinal);
    jobs.push({ jobId: job.jobId, updatedAt: job.updatedAt, notes });
  }
  jobs.sort((a, b) => b.updatedAt - a.updatedAt || (a.jobId < b.jobId ? -1 : a.jobId > b.jobId ? 1 : 0));
  return { version: 1, jobs };
}

/**
 * Every kept job's notes for a project, most recently written first. A stored value that does not read back whole is
 * reported as `corrupt` (and left in storage untouched); unavailable storage reads as no notes.
 */
export function readContextNotes(projectId: string, storage: () => StorageLike = defaultStorage): ContextNotesRead {
  let raw: string | null;
  try { raw = storage().getItem(contextNotesKey(projectId)); } catch { return { corrupt: false, jobs: [] }; }
  const envelope = decode(raw);
  return envelope ? { corrupt: false, jobs: envelope.jobs } : { corrupt: true, jobs: [] };
}

/**
 * Records one note, replacing an earlier note for the same photo of the same job (a resumed run). A job already at
 * the cap keeps its first notes, and a project already holding the most jobs refuses a new job. Returns false, writing
 * nothing, when the note is malformed, a cap refuses it, the stored value is corrupt, or storage refuses.
 */
export function recordContextNote(projectId: string, note: ContextNoteV1, now: number,
  storage: () => StorageLike = defaultStorage): boolean {
  if (typeof projectId !== 'string' || projectId.length === 0 || !JOB_ID.test(note?.jobId ?? '')
    || !validNote(note, note.jobId) || !count(now)) return false;
  try {
    const local = storage();
    const key = contextNotesKey(projectId);
    const envelope = decode(local.getItem(key));
    if (!envelope) return false;
    const { jobs } = envelope;
    const current = jobs.find(job => job.jobId === note.jobId);
    const others = jobs.filter(job => job.jobId !== note.jobId);
    const existing = current?.notes ?? [];
    const replaced = existing.some(entry => entry.ordinal === note.ordinal);
    if (!current && jobs.length >= MAX_CONTEXT_NOTE_JOBS) return false;
    if (!replaced && existing.length >= MAX_CONTEXT_NOTES_PER_JOB) return false;
    const notes = replaced
      ? existing.map(entry => (entry.ordinal === note.ordinal ? note : entry))
      : [...existing, note].sort((a, b) => a.ordinal - b.ordinal);
    const job: ContextNotesJobV1 = { jobId: note.jobId, updatedAt: Math.max(now, current?.updatedAt ?? 0), notes };
    const next: Envelope = { version: 1, jobs: [job, ...others] };
    local.setItem(key, JSON.stringify(next));
    return true;
  } catch {
    return false;
  }
}
