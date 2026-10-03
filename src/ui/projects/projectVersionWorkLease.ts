/** Save Version exclusion survives dock replacement; only its scalar owner can release it. */
let pending: symbol | null = null;
const listeners = new Set<() => void>();

export const getProjectVersionWorkLease = () => pending;
export function subscribeProjectVersionWorkLease(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function publish() {
  for (const listener of [...listeners]) {
    try { listener(); } catch { /* Presentation failure cannot interrupt lease ownership. */ }
  }
}
export function claimProjectVersionWorkLease(): symbol | null {
  if (pending !== null) return null;
  const lease = Symbol('project-version-work');
  pending = lease;
  publish();
  return pending === lease ? lease : null;
}
export function releaseProjectVersionWorkLease(lease: symbol): void {
  if (pending !== lease) return;
  pending = null;
  publish();
}
