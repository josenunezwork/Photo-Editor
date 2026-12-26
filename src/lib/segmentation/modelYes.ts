/** The person's recorded yes to one on-device model's one-time download. */
export interface ModelYes {
  /** Whether they said yes on this device. Storage that cannot be read counts as no. */
  readonly allowed: () => boolean;
  /** Call only from their press on Download (or Try Again). */
  readonly remember: () => void;
  /** Their Not Now or Cancel: nothing downloads the model until they are asked and press Download again. */
  readonly withdraw: () => void;
}

export function modelYes(key: string): ModelYes {
  /** The yes when this browser would not store it: it holds until the page closes. */
  let allowedThisVisit = false;
  const stored = (): boolean => {
    try { return globalThis.localStorage?.getItem(key) === '1'; } catch { return false; }
  };
  return {
    allowed: () => allowedThisVisit || stored(),
    remember() {
      // Unwritable storage only means the question is asked again on the next visit.
      try { globalThis.localStorage?.setItem(key, '1'); } catch { /* Kept for this visit. */ }
      allowedThisVisit = !stored();
    },
    withdraw() {
      allowedThisVisit = false;
      try { globalThis.localStorage?.removeItem(key); } catch { /* Storage that cannot be written held no yes. */ }
    },
  };
}
