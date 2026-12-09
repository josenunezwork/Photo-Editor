/**
 * "Not Now" on a project's suggested look, remembered per project on this device the way the first-run hint is
 * remembered, so the page never re-runs the suggestion on every visit. Storage that is missing or throws reads as
 * dismissed: without memory the suggestion would start again on every visit.
 */
export const LOOK_PROPOSAL_STORAGE_KEY = 'gimpshop:lookProposalDismissed';
const listeners = new Set<() => void>();
/** The last raw value read, so `useSyncExternalStore` sees a stable snapshot between writes. */
let cache: { readonly raw: string | null; readonly ids: ReadonlySet<string> } | null = null;

function dismissedIds(): ReadonlySet<string> | null {
  let raw: string | null;
  try { raw = localStorage.getItem(LOOK_PROPOSAL_STORAGE_KEY); } catch { return null; }
  if (cache?.raw === raw) return cache.ids;
  let ids: ReadonlySet<string> = new Set();
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) ids = new Set(parsed.filter((id): id is string => typeof id === 'string'));
  } catch { /* A damaged value dismisses nothing; the next write replaces it. */ }
  cache = { raw, ids };
  return ids;
}

export function lookProposalDismissed(projectId: string): boolean {
  const ids = dismissedIds();
  return ids === null || ids.has(projectId);
}

/** `dismissed` false brings the suggestion back for this project (the band's way back). */
export function setLookProposalDismissed(projectId: string, dismissed: boolean): void {
  const ids = new Set(dismissedIds() ?? []);
  if (dismissed) ids.add(projectId); else ids.delete(projectId);
  try { localStorage.setItem(LOOK_PROPOSAL_STORAGE_KEY, JSON.stringify([...ids])); } catch { /* Best effort. */ }
  for (const listener of listeners) listener();
}

export function subscribeLookProposalDismissals(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
