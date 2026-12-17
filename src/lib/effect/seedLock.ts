/**
 * Which effect nodes have their seed locked. Session-scoped on purpose: it lives for the page's lifetime, is never
 * written into the document or a project file, and is forgotten on reload.
 */
const locked = new Set<string>();
const listeners = new Set<() => void>();

export function isSeedLocked(nodeId: string): boolean {
  return locked.has(nodeId);
}

export function setSeedLocked(nodeId: string, value: boolean): void {
  if (locked.has(nodeId) === value) return;
  if (value) locked.add(nodeId); else locked.delete(nodeId);
  for (const listener of [...listeners]) listener();
}

export function subscribeSeedLock(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
