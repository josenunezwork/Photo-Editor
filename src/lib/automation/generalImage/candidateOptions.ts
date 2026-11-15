export type GeneralImageCandidateCount = 1 | 3;
const KEY = 'gimpshop.engine.candidateCount';
const listeners = new Set<() => void>();
let remembered: GeneralImageCandidateCount | undefined;

export function readGeneralImageCandidateCount(): GeneralImageCandidateCount {
  if (remembered !== undefined) return remembered;
  try { remembered = typeof localStorage !== 'undefined' && localStorage.getItem(KEY) === '3' ? 3 : 1; }
  catch { remembered = 1; }
  return remembered;
}

export function setGeneralImageCandidateCount(count: GeneralImageCandidateCount): void {
  remembered = count;
  try { localStorage.setItem(KEY, String(count)); } catch { /* The choice still works when device storage is unavailable. */ }
  for (const listener of listeners) listener();
}

export function subscribeGeneralImageCandidateCount(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Admission uses the full per-image ceiling, never an optimistic estimate or a larger allowance. */
export function generalImageCandidateCostFits(count: GeneralImageCandidateCount, ceiling: number | null | undefined, remaining: number): boolean {
  return Number.isSafeInteger(ceiling) && ceiling! > 0 && Number.isSafeInteger(remaining) && remaining >= count * ceiling!;
}
