/**
 * Shadow log of released photos' scene classes: per project and Look, per job, which photo (by ordinal) a run released
 * and what its scene looked like. Kept in localStorage under one key per project, Look and job (keys nothing else
 * writes), capped, never sent anywhere, and read only by the shadow scene-tighten meter. One key per job means two tabs
 * running different jobs never read-modify-write the same value.
 * Bounds: a job's value stays at or under `MAX_SCENE_LOG_BYTES` (further photos are refused, the first ones kept), and a
 * project + Look keeps its newest `MAX_SCENE_LOG_JOBS` jobs (a new job's first write drops the oldest job's log). A value
 * that does not read back whole is ignored on read and replaced by that job's next write; nothing here throws.
 */
import { isPhotoScene, type PhotoSceneV1 } from './contextTypes';

/** Largest stored value for one job, in UTF-16 code units (ASCII here, so bytes). */
export const MAX_SCENE_LOG_BYTES = 8 * 1024;
/** Jobs kept per project and Look; a new job's first write drops the least recently written job beyond this. */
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

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;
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

/** One job's released scenes, or null when there is no readable log for it (missing, corrupt or storage unavailable). */
export function readReleasedScenes(projectId: string, lookId: string, jobId: string,
  storage: () => StorageLike = defaultStorage): ReleasedSceneJobV1 | null {
  try {
    const raw = storage().getItem(photoSceneLogKey(projectId, lookId, jobId));
    return raw === null ? null : decodeJob(raw, jobId);
  } catch {
    return null;
  }
}

/**
 * Records one released photo's scene, replacing an earlier entry for the same ordinal (a resumed run). Returns false,
 * writing nothing, when an argument is malformed, the job's value would pass `MAX_SCENE_LOG_BYTES`, or storage refuses.
 * A corrupt value under this job's key is replaced. A new job's first write drops the least recently written jobs of
 * the same project and Look so that at most `MAX_SCENE_LOG_JOBS` remain.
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
    const tuple = [entry.ordinal, entry.scene.backdrop, entry.scene.lighting] as const;
    const kept = (current?.entries ?? []).filter(e => e.ordinal !== entry.ordinal)
      .map(e => [e.ordinal, e.scene.backdrop, e.scene.lighting] as const);
    const entries = [...kept, tuple].sort((a, b) => a[0] - b[0]);
    const next: JobRecord = { version: 1, jobId, updatedAt: Math.max(now, current?.updatedAt ?? 0), entries };
    const text = JSON.stringify(next);
    if (text.length > MAX_SCENE_LOG_BYTES) return false;
    if (raw === null) dropOldestJobs(local, projectId, lookId, jobId);
    local.setItem(key, text);
    return true;
  } catch {
    return false;
  }
}

/** Keeps the newest `MAX_SCENE_LOG_JOBS - 1` other jobs (by last write; an unreadable value counts as oldest). */
function dropOldestJobs(local: StorageLike, projectId: string, lookId: string, newJobId: string): void {
  const others = lookJobIds(local, projectId, lookId).filter(id => id !== newJobId).map(id => {
    const raw = local.getItem(photoSceneLogKey(projectId, lookId, id));
    return { id, at: raw === null ? -1 : decodeJob(raw, id)?.updatedAt ?? -1 };
  });
  if (others.length < MAX_SCENE_LOG_JOBS) return;
  others.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const { id } of others.slice(0, others.length - (MAX_SCENE_LOG_JOBS - 1))) {
    local.removeItem(photoSceneLogKey(projectId, lookId, id));
  }
}
