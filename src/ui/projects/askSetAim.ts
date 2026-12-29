/**
 * The photos of the live set that Ask's next sentence is about, chosen on the project's grid ("Say What to Do with These
 * 19…"). Session only. It lives with the project screens so that the grid and the composer both read it without loading
 * the other; the set itself takes it when the sentence is sent (askSetOwnWish).
 */
export interface AskSetAim { readonly projectId: string; readonly refIds: readonly string[] }

let aim: AskSetAim | null = null;
const listeners = new Set<() => void>();

export function aimAskSet(next: AskSetAim | null): void {
  const wanted = next && next.refIds.length > 0 ? next : null;
  if (aim === wanted) return;
  aim = wanted;
  for (const listener of [...listeners]) listener();
}

export const askSetAim = (): AskSetAim | null => aim;

export function subscribeAskSetAim(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
