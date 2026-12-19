/**
 * In-app departure guard for a running project export. The Project Detail page registers it
 * only while an export is running; every in-app way out of the page asks it first. With no
 * guard registered (idle, finished, another page) departure proceeds at once. Closing the tab
 * is a separate concern owned by the job coordinator, not by this guard.
 */
type DepartureGuard = (proceed: () => void, onCancel?: () => void) => void;

let active: DepartureGuard | null = null;

/** Registers the page's guard; the returned function removes it only if it is still the active one. */
export function registerExportDepartureGuard(guard: DepartureGuard): () => void {
  active = guard;
  return () => { if (active === guard) active = null; };
}

/** Runs `proceed` now, or after the person confirms when an export is running. Calls `onCancel` if declined. */
export function guardExportDeparture(proceed: () => void, onCancel?: () => void): void {
  if (active) active(proceed, onCancel);
  else proceed();
}
