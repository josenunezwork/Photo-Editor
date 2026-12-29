/**
 * Shadow log of released photos' scene classes: per project and Look, per job, which photo (by ordinal) a run released
 * and what its scene looked like. Kept in localStorage under one key per project, Look and job (keys nothing else
 * writes), capped, never sent anywhere, and read only by the shadow scene-tighten meter. One key per job means two tabs
 * running different jobs never read-modify-write the same value.
 * Bounds: a job's value stays at or under `MAX_SCENE_LOG_BYTES` (further photos are refused, the first ones kept), and a
 * project + Look holds at most `MAX_SCENE_LOG_JOBS` jobs (a further job is refused, the earlier logs kept). Nothing here
 * removes or overwrites a stored value it cannot read: such a value reads as `UNREADABLE_SCENE_LOG` (so readers report it
 * rather than treat it as no log) and its job's writes are refused, so deleting stored scene history stays the owner's
 * call. Nothing here throws.
 */
import { storeText } from '@/lib/platform/storedList';
import { isPhotoScene, type PhotoSceneV1 } from './contextTypes';

/** Largest stored value for one job, in UTF-16 code units (ASCII here, so bytes). */
export const MAX_SCENE_LOG_BYTES = 8 * 1024;
/** Jobs logged per project and Look; a further job's writes are refused (nothing is dropped to make room). */
export const MAX_SCENE_LOG_JOBS = 20;

const KEY_PREFIX = 'gimpshop.photoSceneLog.v1:';
const JOB_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/;

export interface ReleasedSceneEntry {
  readonly ordinal: number;
  readonly scene: PhotoSceneV1;
}

export interface ReleasedSceneJobV1 {
  readonly jobId: string;
  /** Last write (epoch ms): when the run last released a photo. */
  readonly updatedAt: number;
  /** In ordinal order, one per ordinal. */
  readonly entries: readonly ReleasedSceneEntry[];
}

/** Stored as `[ordinal, backdrop, lighting]` tuples so a job of a few hundred photos fits the cap. */
interface JobRecord {
  readonly version: 1;
  readonly jobId: string;
  readonly updatedAt: number;
  readonly entries: readonly (readonly [number, string, string])[];
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'key' | 'length'>;
const defaultStorage = (): StorageLike => globalThis.localStorage;

/** One job's key: the prefix then `[projectId, lookId, jobId]` as JSON, so no id can read as another's. */
export const photoSceneLogKey = (projectId: string, lookId: string, jobId: string) =>
  `${KEY_PREFIX}${JSON.stringify([projectId, lookId, jobId])}`;

const count = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const validId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 256;

function lookJobIds(local: StorageLike, projectId: string, lookId: string): string[] {
  const prefix = `${KEY_PREFIX}[${JSON.stringify(projectId)},${JSON.stringify(lookId)},`;
  const ids: string[] = [];
  for (let i = 0; i < local.length; i++) {
    const key = local.key(i);
    if (key === null || !key.startsWith(prefix)) continue;
    let parsed: unknown;
    try { parsed = JSON.parse(key.slice(KEY_PREFIX.length)); } catch { continue; }
    if (Array.isArray(parsed) && parsed.length === 3 && parsed[0] === projectId && parsed[1] === lookId
      && typeof parsed[2] === 'string') ids.push(parsed[2]);
  }
  return ids;
}

/** One job's record, or null when the value is malformed, another version, for another job, duplicated or over the cap. */
function decodeJob(raw: string, jobId: string): ReleasedSceneJobV1 | null {
  if (raw.length > MAX_SCENE_LOG_BYTES) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return null; }
  const job = parsed as Partial<JobRecord> | null;
  if (!job || typeof job !== 'object' || job.version !== 1 || job.jobId !== jobId || !count(job.updatedAt)
    || !Array.isArray(job.entries)) return null;
  const seen = new Set<number>();
  const entries: ReleasedSceneEntry[] = [];
  for (const value of job.entries as unknown[]) {
    if (!Array.isArray(value) || value.length !== 3 || !count(value[0]) || seen.has(value[0])) return null;
    const scene = { backdrop: value[1], lighting: value[2] };
    if (!isPhotoScene(scene)) return null;
    seen.add(value[0]);
    entries.push({ ordinal: value[0], scene: { backdrop: scene.backdrop, lighting: scene.lighting } });
  }
  entries.sort((a, b) => a.ordinal - b.ordinal);
  return { jobId, updatedAt: job.updatedAt, entries };
}

/** Read result for a job whose key holds a value that does not decode (corrupt, another version, over the cap). */
export const UNREADABLE_SCENE_LOG = 'unreadable';

/**
 * One job's released scenes; null when there is no log (missing, or storage unavailable); `UNREADABLE_SCENE_LOG` when a
 * value is stored but does not decode, so a caller can report that history instead of treating it as absent.
 */
export function readReleasedScenes(projectId: string, lookId: string, jobId: string,
  storage: () => StorageLike = defaultStorage): ReleasedSceneJobV1 | typeof UNREADABLE_SCENE_LOG | null {
  let raw: string | null;
  try {
    raw = storage().getItem(photoSceneLogKey(projectId, lookId, jobId));
  } catch {
    return null;
  }
  return raw === null ? null : decodeJob(raw, jobId) ?? UNREADABLE_SCENE_LOG;
}

/**
 * Records one released photo's scene, replacing an earlier entry for the same ordinal (a resumed run). Returns false,
 * writing nothing, when an argument is malformed, the job's value would pass `MAX_SCENE_LOG_BYTES`, the value under
 * this job's key does not read back whole (it is kept as it is), this is a new job and the project + Look already holds
 * `MAX_SCENE_LOG_JOBS` jobs, or storage refuses. Its only storage write is the one `setItem` of this job's key.
 */
export function recordReleasedScene(projectId: string, lookId: string, jobId: string, entry: ReleasedSceneEntry,
  now: number, storage: () => StorageLike = defaultStorage): boolean {
  if (!validId(projectId) || !validId(lookId) || !JOB_ID.test(jobId ?? '') || !entry || !count(entry.ordinal)
    || !isPhotoScene(entry.scene) || !count(now)) return false;
  try {
    const local = storage();
    const key = photoSceneLogKey(projectId, lookId, jobId);
    const raw = local.getItem(key);
    const current = raw === null ? null : decodeJob(raw, jobId);
    if (raw !== null && current === null) return false;
    if (raw === null && lookJobIds(local, projectId, lookId).filter(id => id !== jobId).length >= MAX_SCENE_LOG_JOBS) {
      return false;
    }
    const tuple = [entry.ordinal, entry.scene.backdrop, entry.scene.lighting] as const;
    const kept = (current?.entries ?? []).filter(e => e.ordinal !== entry.ordinal)
      .map(e => [e.ordinal, e.scene.backdrop, e.scene.lighting] as const);
    const entries = [...kept, tuple].sort((a, b) => a[0] - b[0]);
    const next: JobRecord = { version: 1, jobId, updatedAt: Math.max(now, current?.updatedAt ?? 0), entries };
    const text = JSON.stringify(next);
    if (text.length > MAX_SCENE_LOG_BYTES) return false;
    return storeText(key, text, true, local);
  } catch {
    return false;
  }
}
