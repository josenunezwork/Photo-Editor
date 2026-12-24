import { sampleOrder } from '@/lib/automation/project/record/sampleOrder';

/**
 * The member sent first: the one the person chose while it is still one of these photos, else a fixed order from the
 * run id. The fixed pick is not first in line, not chosen by a model, and claims nothing about which photo is typical
 * or hardest; the card shows it before the person approves, so they can choose another.
 */
export async function pickFirstMember(jobId: string, refIds: readonly string[], chosen: string | null = null): Promise<string | null> {
  if (refIds.length === 0) return null;
  if (chosen !== null && refIds.includes(chosen)) return chosen;
  // Sorted first so the order the photos were listed in cannot move the pick.
  const sorted = [...refIds].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const order = await sampleOrder(jobId, sorted.map((_, index) => index));
  return sorted[order[0]!]!;
}
