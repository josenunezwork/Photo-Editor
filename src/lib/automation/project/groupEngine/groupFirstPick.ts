import { sampleOrder } from '@/lib/automation/project/record/sampleOrder';

/** The member sent first. A fixed order from the run id; not first in line, not chosen by a model, no claim about which photo is typical or hardest. */
export async function pickFirstMember(jobId: string, refIds: readonly string[]): Promise<string | null> {
  if (refIds.length === 0) return null;
  // Sorted first so the order the photos were listed in cannot move the pick.
  const sorted = [...refIds].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const order = await sampleOrder(jobId, sorted.map((_, index) => index));
  return sorted[order[0]!]!;
}
