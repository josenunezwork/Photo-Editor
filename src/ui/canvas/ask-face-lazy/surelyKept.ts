import type { AskFaceDoubt } from '@/lib/automation/askFace/askFace';

/** What Keep takes right now: what nobody doubts and what the person accepted. A file with an open doubt waits for their answer, and one they left out stays as it was. */
export function surelyKept({ keeps, left, open }: { readonly keeps: readonly (string | null)[]; /** Doubts without an answer. */ readonly open: readonly AskFaceDoubt[]; /** Files they leave out. */ readonly left: ReadonlySet<string> }): { readonly count: number; /** Files to hand to `keep` beside those left out. */ readonly undecided: readonly string[]; /** Results that wait. */ readonly waits: number } {
  const doubted = new Set(open.flatMap(({ name }) => (name !== undefined && !left.has(name) ? [name] : []))), waiting = keeps.filter(key => key !== null && doubted.has(key));
  return { count: keeps.filter(key => key === null || (!left.has(key) && !doubted.has(key))).length, undecided: [...new Set(waiting)] as string[], waits: waiting.length };
}
