/**
 * Persists a project's photo film on this device so it lives with the project
 * and opens again with the same order, durations, title, tempo, shape, variation,
 * subject framing, and optional sound file. Nothing ever leaves the device.
 */
import { isRecord } from '@/lib/guards';
import {
  clampPhotoDuration,
  MAX_FILM_PHOTOS,
  type FilmShape,
  type FilmTempo,
  type FilmTitleStyle,
  type PhotoSubjectFrame,
} from '@/lib/movingPicture/photoFilmPlan';

import {
  PROJECT_FILM_STORE,
  projectFilmDatabase,
  projectFilmRequest,
  type ProjectFilmKey,
} from './projectFilmDatabase';

/** Cap stored audio blobs at 25 MB so IndexedDB stays responsive and within quota. */
export const MAX_STORED_FILM_AUDIO_BYTES = 25 * 1024 * 1024;

export interface SavedFilmPhotoItem {
  readonly refId: string;
  readonly durationSec: number;
  readonly subject?: PhotoSubjectFrame;
}

export interface SavedFilmAudio {
  readonly name: string;
  readonly type: string;
  readonly blob: Blob;
}

export interface SavedProjectFilm {
  readonly title: string;
  readonly titleStyle: FilmTitleStyle;
  readonly closingText: string;
  readonly tempo: FilmTempo;
  readonly shape: FilmShape;
  readonly variation: number;
  readonly items: readonly SavedFilmPhotoItem[];
  readonly audio: SavedFilmAudio | null;
  readonly updatedAt: number;
}

const isTempo = (v: unknown): v is FilmTempo => v === 'slow' || v === 'medium' || v === 'brisk';
const isShape = (v: unknown): v is FilmShape => v === 'wide' || v === 'square' || v === 'tall';
const isTitleStyle = (v: unknown): v is FilmTitleStyle => v === 'card' || v === 'overlay' || v === 'editorial';
const isUnit = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
const isNewer = (row: unknown) => isRecord(row) && typeof row.v === 'number' && row.v > 1;

function decodeSubject(value: unknown): PhotoSubjectFrame | undefined {
  if (!isRecord(value)) return undefined;
  if (!isUnit(value.focusX) || !isUnit(value.focusY)) return undefined;
  const safeTopY = isUnit(value.safeTopY) ? value.safeTopY : undefined;
  const safeBottomY = isUnit(value.safeBottomY) ? value.safeBottomY : undefined;
  const safeLeftX = isUnit(value.safeLeftX) ? value.safeLeftX : undefined;
  const safeRightX = isUnit(value.safeRightX) ? value.safeRightX : undefined;
  const fromSubjectModel = value.fromSubjectModel === true ? true : undefined;
  return {
    focusX: value.focusX,
    focusY: value.focusY,
    ...(safeTopY !== undefined ? { safeTopY } : {}),
    ...(safeBottomY !== undefined ? { safeBottomY } : {}),
    ...(safeLeftX !== undefined ? { safeLeftX } : {}),
    ...(safeRightX !== undefined ? { safeRightX } : {}),
    ...(value.isObject === true ? { isObject: true } : {}),
    ...(fromSubjectModel ? { fromSubjectModel } : {}),
  };
}

function decodeFilm(row: unknown): SavedProjectFilm | null {
  if (!isRecord(row) || row.v !== 1) return null;
  if (!isTempo(row.tempo) || !isShape(row.shape) || !isTitleStyle(row.titleStyle)) return null;
  if (typeof row.title !== 'string' || typeof row.closingText !== 'string') return null;
  if (typeof row.variation !== 'number' || !Number.isFinite(row.variation)) return null;
  if (!Array.isArray(row.items)) return null;

  const items: SavedFilmPhotoItem[] = [];
  for (const entry of row.items) {
    if (!isRecord(entry) || typeof entry.refId !== 'string' || entry.refId.length === 0) continue;
    const durationSec = clampPhotoDuration(typeof entry.durationSec === 'number' ? entry.durationSec : 3.0);
    const subject = decodeSubject(entry.subject);
    items.push({ refId: entry.refId, durationSec, ...(subject ? { subject } : {}) });
    if (items.length >= MAX_FILM_PHOTOS) break;
  }
  if (items.length === 0) return null;

  let audio: SavedFilmAudio | null = null;
  if (isRecord(row.audio) && typeof row.audio.name === 'string' && row.audio.blob instanceof Blob) {
    audio = {
      name: row.audio.name,
      type: typeof row.audio.type === 'string' ? row.audio.type : row.audio.blob.type,
      blob: row.audio.blob,
    };
  }

  return {
    title: row.title,
    titleStyle: row.titleStyle,
    closingText: row.closingText,
    tempo: row.tempo,
    shape: row.shape,
    variation: Math.max(0, Math.floor(row.variation)),
    items,
    audio,
    updatedAt: typeof row.updatedAt === 'number' && Number.isFinite(row.updatedAt) ? row.updatedAt : 0,
  };
}

/** Reads the saved film for `project`, or `null` when none exists or the row is unreadable. */
export async function readProjectFilm(project: ProjectFilmKey): Promise<SavedProjectFilm | null> {
  try {
    const row = await projectFilmDatabase.transact(
      PROJECT_FILM_STORE,
      'readonly',
      (tx) => projectFilmRequest(tx.objectStore(PROJECT_FILM_STORE).get([project.id, project.createdAt]) as IDBRequest<unknown>),
    );
    return decodeFilm(row);
  } catch {
    return null;
  }
}

export { hasProjectFilm } from './projectFilmDatabase';

/** Saves the project's film locally. Never overwrites rows written by a newer schema version. */
export async function writeProjectFilm(project: ProjectFilmKey, film: SavedProjectFilm): Promise<void> {
  const safeAudio = film.audio && film.audio.blob.size <= MAX_STORED_FILM_AUDIO_BYTES
    ? film.audio
    : null;
  await projectFilmDatabase.transact(PROJECT_FILM_STORE, 'readwrite', async (tx) => {
    const store = tx.objectStore(PROJECT_FILM_STORE);
    const kept = await projectFilmRequest(store.get([project.id, project.createdAt]) as IDBRequest<unknown>);
    if (isNewer(kept)) return;
    store.put({
      v: 1,
      projectId: project.id,
      projectCreatedAt: project.createdAt,
      title: film.title,
      titleStyle: film.titleStyle,
      closingText: film.closingText,
      tempo: film.tempo,
      shape: film.shape,
      variation: film.variation,
      items: film.items.slice(0, MAX_FILM_PHOTOS),
      audio: safeAudio,
      updatedAt: film.updatedAt || Date.now(),
    });
  });
}
