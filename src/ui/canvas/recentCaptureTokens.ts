/**
 * A tiny, local-only ordering ledger for File System Access capabilities which
 * are being associated with a deterministic Home/Recents id. A capture can
 * outlive decoding, so a failed newer open may restore an earlier capture only
 * while that earlier capture is genuinely still in flight.
 */
export interface RecentCaptureTokenLedger {
  readonly active: Set<object>;
  readonly latest: Map<string, object>;
  /** Weak links retain no completed admission by themselves. */
  readonly predecessors: WeakMap<object, object | undefined>;
}

export interface RecentCaptureAdmission {
  readonly previousLatestToken: object | undefined;
  readonly token: object;
}

export function admitRecentCapture(ledger: RecentCaptureTokenLedger, id: string, token: object): RecentCaptureAdmission {
  const previousLatestToken = ledger.latest.get(id);
  ledger.predecessors.set(token, previousLatestToken);
  ledger.active.add(token);
  ledger.latest.set(id, token);
  return { previousLatestToken, token };
}

export function isCurrentRecentCapture(ledger: RecentCaptureTokenLedger, id: string, token: object): boolean {
  return ledger.latest.get(id) === token;
}

/** Retires a completed, cancelled, or superseded capture. */
export function retireRecentCapture(ledger: RecentCaptureTokenLedger, id: string, token: object): void {
  ledger.active.delete(token);
  if (ledger.latest.get(id) === token) ledger.latest.delete(id);
}

/**
 * A decode/open failed before its capture could settle. Do not resurrect a
 * prior token unless it remains active: an already-settled A must never become
 * current again merely because a later B failed.
 */
export function retireFailedRecentAdmission(
  ledger: RecentCaptureTokenLedger,
  id: string,
  token: object,
  previousLatestToken: object | undefined,
): void {
  ledger.active.delete(token);
  if (ledger.latest.get(id) !== token) return;
  let candidate = previousLatestToken;
  while (candidate && !ledger.active.has(candidate)) {
    candidate = ledger.predecessors.get(candidate);
  }
  if (candidate) ledger.latest.set(id, candidate);
  else ledger.latest.delete(id);
}
