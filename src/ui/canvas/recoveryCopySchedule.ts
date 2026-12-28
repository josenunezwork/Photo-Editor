/**
 * When the recovery copies of changed photos are written. A copy has a time by which it is due, which neither the next edit
 * nor a change of photos can put off: waiting for a person to pause left a busy hour without a single copy.
 */

/** Quiet after a photo's last change before it is copied. */
export const COPY_REST_MS = 1000;
/** The longest a change waits while the person goes on changing the same photo. */
export const COPY_LATEST_MS = 3000;
/** From here on the app says that a change has no copy. */
export const COPY_LATE_MS = 10_000;
/** A copy that failed is tried again after two seconds, then ever later, at most this long. */
const COPY_RETRY_MAX_MS = 60_000;

export interface UnstoredPhoto {
  readonly tabId: string;
  /** What a copy would hold; compared part by part, so any new part is a new change. */
  readonly state: readonly unknown[];
  readonly inFront: boolean;
}

interface Waiting {
  state: readonly unknown[];
  changedAt: number;
  /** When the oldest change without a copy was made. */
  since: number;
  notBefore: number;
  failures: number;
}

export interface RecoveryCopySchedule {
  /** Something about an open photo may have changed. */
  look: () => void;
  /** Writes what has no copy at once: the page may be gone in a moment. */
  hurry: () => void;
  stop: () => void;
}

export function createRecoveryCopySchedule({ unstored, deferMs, write, tellLate }: {
  /** The photos whose present state no copy on this device holds. */
  unstored: () => readonly UnstoredPhoto[];
  /** How long to wait for a stroke, a pan or a change of photos; 0 means now. `overdue` is past the latest time. */
  deferMs: (overdue: boolean) => number;
  /** Resolves with the photos that got a copy, which may be of a moment before their latest change. */
  write: (tabIds: readonly string[]) => Promise<ReadonlySet<string>>;
  tellLate: (tabIds: readonly string[]) => void;
}): RecoveryCopySchedule {
  const waiting = new Map<string, Waiting>();
  let timer = null as ReturnType<typeof setTimeout> | null;
  let lateTimer = null as ReturnType<typeof setTimeout> | null;
  let writing = false;
  let hurried = false;
  let stopped = false;

  const same = (a: readonly unknown[], b: readonly unknown[]) => a.length === b.length && a.every((part, index) => part === b[index]);

  const read = (): readonly UnstoredPhoto[] => {
    const now = Date.now(), photos = unstored(), open = new Set(photos.map(({ tabId }) => tabId));
    for (const tabId of waiting.keys()) if (!open.has(tabId)) waiting.delete(tabId);
    for (const { tabId, state } of photos) {
      const known = waiting.get(tabId);
      if (!known) waiting.set(tabId, { state, changedAt: now, since: now, notBefore: 0, failures: 0 });
      else if (!same(known.state, state)) Object.assign(known, { state, changedAt: now });
    }
    return photos;
  };

  /** A photo a person has left is not being changed any more, so nothing is gained by waiting. */
  const dueAt = ({ tabId, inFront }: UnstoredPhoto): number => {
    const photo = waiting.get(tabId)!;
    const wanted = hurried || !inFront ? 0 : Math.min(photo.changedAt + COPY_REST_MS, photo.since + COPY_LATEST_MS);
    return Math.max(wanted, photo.notBefore);
  };

  const wake = (ms: number): void => {
    if (timer !== null) clearTimeout(timer);
    timer = stopped ? null : setTimeout(run, Math.max(0, ms));
  };

  /** Wakes itself for the next photo to become late: a write that hangs answers nobody, and then this is all that speaks. */
  const sayWhatIsLate = (): void => {
    const now = Date.now(), rest = [...waiting.values()].map(({ since }) => since + COPY_LATE_MS - now).filter((ms) => ms > 0);
    tellLate([...waiting].filter(([, { since }]) => now - since >= COPY_LATE_MS).map(([tabId]) => tabId));
    if (lateTimer !== null) clearTimeout(lateTimer);
    lateTimer = stopped || rest.length === 0 ? null : setTimeout(() => { read(); sayWhatIsLate(); }, Math.min(...rest));
  };

  const look = (): void => {
    const photos = read();
    sayWhatIsLate();
    if (writing) return;
    if (photos.length === 0) {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      hurried = false;
      return;
    }
    wake(Math.min(...photos.map(dueAt)) - Date.now());
  };

  function run(): void {
    timer = null;
    const now = Date.now(), due = read().filter((photo) => dueAt(photo) <= now);
    sayWhatIsLate();
    if (due.length === 0) { look(); return; }
    const wait = deferMs(hurried || due.some(({ tabId }) => now - waiting.get(tabId)!.since >= COPY_LATEST_MS));
    if (wait > 0) { wake(wait); return; }
    hurried = false;
    writing = true;
    const begun = new Map(due.map(({ tabId, state }) => [tabId, state]));
    // The change that waits longest goes first.
    const tabIds = [...begun.keys()].sort((a, b) => waiting.get(a)!.since - waiting.get(b)!.since);
    const settle = (stored: ReadonlySet<string>): void => {
      writing = false;
      const left = new Set(read().map(({ tabId }) => tabId)), end = Date.now();
      for (const [tabId, state] of begun) {
        const photo = waiting.get(tabId);
        if (!photo || !left.has(tabId)) continue;
        if (stored.has(tabId)) Object.assign(photo, { since: Math.max(photo.since, now), notBefore: 0, failures: 0 });
        // A person drawing on it is no failure: it is tried again once they let go.
        else if (same(photo.state, state) && deferMs(true) === 0) {
          photo.failures += 1;
          photo.notBefore = end + Math.min(COPY_RETRY_MAX_MS, 1000 * 2 ** photo.failures);
        }
      }
      look();
    };
    write(tabIds).catch(() => new Set<string>()).then(settle);
  }

  return {
    look,
    hurry: () => { hurried = true; look(); },
    stop: () => {
      stopped = true;
      for (const id of [timer, lateTimer]) if (id !== null) clearTimeout(id);
      timer = lateTimer = null;
    },
  };
}
