// The person's recorded yes or "not today" choice for the on-device MI-GAN fill model's one-time download.
// No React, worker or model imports, and names no URL, so both the fill trigger and the prompt line can read it
// without loading the model's runtime.

export const MIGAN_MODEL_ALLOWED_KEY = 'gimpshop.inpaintModelAllowed.v1';
export const MIGAN_MODEL_DECLINED_DAY_KEY = 'gimpshop.inpaintModelDeclinedDay.v1';

/** In-memory fallbacks when browser storage is blocked (e.g. private browsing). */
let allowedThisVisit = false;
let declinedDayThisVisit: string | null = null;
const listeners = new Set<() => void>();

/** Local calendar day as YYYY-MM-DD so "no second question that day" resets at midnight local time. */
export function localCalendarDay(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function notify(): void {
  for (const listener of [...listeners]) listener();
}

const onStorage = (event: StorageEvent): void => {
  if (event.key === MIGAN_MODEL_ALLOWED_KEY || event.key === MIGAN_MODEL_DECLINED_DAY_KEY || event.key === null) {
    notify();
  }
};

function storedYes(): boolean {
  try {
    return globalThis.localStorage?.getItem(MIGAN_MODEL_ALLOWED_KEY) === '1';
  } catch {
    return false;
  }
}

function storedDeclinedDay(): string | null {
  try {
    return globalThis.localStorage?.getItem(MIGAN_MODEL_DECLINED_DAY_KEY) ?? null;
  } catch {
    return null;
  }
}

/** Whether the person said yes to the one-time download on this device. */
export function miganModelAllowed(): boolean {
  return allowedThisVisit || storedYes();
}

/** Whether the person pressed Not Now earlier today. Resets automatically the next calendar day. */
export function miganModelDeclinedToday(now: Date = new Date()): boolean {
  if (miganModelAllowed()) return false;
  const today = localCalendarDay(now);
  return declinedDayThisVisit === today || storedDeclinedDay() === today;
}

/** Call only from the person's press on Download (or Try Again). */
export function rememberMiganModelYes(): void {
  declinedDayThisVisit = null;
  try {
    globalThis.localStorage?.setItem(MIGAN_MODEL_ALLOWED_KEY, '1');
    globalThis.localStorage?.removeItem(MIGAN_MODEL_DECLINED_DAY_KEY);
  } catch {
    // Unwritable storage only means the question is asked again on the next visit.
  }
  allowedThisVisit = !storedYes();
  notify();
}

/** Not Now: takes back any yes and suppresses asking again for the rest of this calendar day. */
export function declineMiganModelForToday(now: Date = new Date()): void {
  const today = localCalendarDay(now);
  allowedThisVisit = false;
  declinedDayThisVisit = today;
  try {
    globalThis.localStorage?.removeItem(MIGAN_MODEL_ALLOWED_KEY);
    globalThis.localStorage?.setItem(MIGAN_MODEL_DECLINED_DAY_KEY, today);
  } catch {
    // Unwritable storage keeps the refusal in memory for this visit.
  }
  notify();
}

/** Cancel on a running download: withdraws the yes without suppressing a later question. */
export function withdrawMiganModelYes(): void {
  allowedThisVisit = false;
  try {
    globalThis.localStorage?.removeItem(MIGAN_MODEL_ALLOWED_KEY);
  } catch {
    // Unwritable storage held no yes to remove.
  }
  notify();
}

export function subscribeMiganModelChoice(listener: () => void): () => void {
  if (listeners.size === 0 && typeof window !== 'undefined') window.addEventListener('storage', onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
  };
}

/** Test seam: clears both stored and in-memory choices. */
export function resetMiganModelChoiceForTests(): void {
  allowedThisVisit = false;
  declinedDayThisVisit = null;
  try {
    globalThis.localStorage?.removeItem(MIGAN_MODEL_ALLOWED_KEY);
    globalThis.localStorage?.removeItem(MIGAN_MODEL_DECLINED_DAY_KEY);
  } catch {
    // Ignore storage errors in tests.
  }
  notify();
}
