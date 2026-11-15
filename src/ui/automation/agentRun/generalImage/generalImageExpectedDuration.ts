import { GENERAL_IMAGE_CANVAS_RESULT_COPY as COPY } from './generalImageCanvasResultCopy';

export const GENERAL_IMAGE_EXPECTED_DURATION_STORAGE_KEY = 'gimpshop.generalImage.expectedDurationV1';
const MAX_RECORDED_DURATIONS = 6;
const MIN_RECORDED_DURATION_MS = 1_000;
const MAX_RECORDED_DURATION_MS = 1_200_000;

export interface ExpectedDurationStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): ExpectedDurationStorage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function validDurationMs(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= MIN_RECORDED_DURATION_MS && value <= MAX_RECORDED_DURATION_MS;
}

/** Reads the bounded rolling history of completed engine durations on this device. */
export function readExpectedEngineDurations(storage: ExpectedDurationStorage | null = defaultStorage()): readonly number[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(GENERAL_IMAGE_EXPECTED_DURATION_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(validDurationMs).slice(-MAX_RECORDED_DURATIONS).map(ms => Math.round(ms));
  } catch {
    return [];
  }
}

/** Appends one measured engine duration to local storage, retaining only the newest rolling entries. */
export function recordCompletedEngineDuration(durationMs: number, storage: ExpectedDurationStorage | null = defaultStorage()): readonly number[] {
  const existing = readExpectedEngineDurations(storage);
  if (!validDurationMs(durationMs)) return existing;
  const next = [...existing, Math.round(durationMs)].slice(-MAX_RECORDED_DURATIONS);
  if (storage) {
    try {
      storage.setItem(GENERAL_IMAGE_EXPECTED_DURATION_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Storage quota or privacy mode does not block keeping or viewing a result.
    }
  }
  return next;
}

/** Formats prior device durations into honest plain words without percentages. */
export function formatExpectedEngineDuration(durationsMs: readonly number[]): string {
  const valid = durationsMs.filter(validDurationMs);
  if (valid.length === 0) return COPY.expectedFirstRun;
  const sorted = [...valid].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  const medianMs = sorted.length % 2 === 1
    ? sorted[middle]!
    : (sorted[middle - 1]! + sorted[middle]!) / 2;
  const seconds = Math.round(medianMs / 1_000);
  if (seconds >= 50 && seconds <= 70) return COPY.expectedFirstRun;
  if (seconds < 50) {
    const rounded = Math.max(5, Math.round(seconds / 5) * 5);
    return COPY.expectedSeconds(rounded);
  }
  const rounded = Math.round(seconds / 10) * 10;
  const wholeMinutes = Math.floor(rounded / 60);
  const remainderSeconds = rounded % 60;
  if (remainderSeconds === 0) return COPY.expectedMinutes(wholeMinutes);
  return COPY.expectedMinutesSeconds(wholeMinutes, remainderSeconds);
}

/** Returns the expected-time phrase for the current device from its rolling local history. */
export function readExpectedEngineDurationLabel(storage: ExpectedDurationStorage | null = defaultStorage()): string {
  return formatExpectedEngineDuration(readExpectedEngineDurations(storage));
}
