export type GeneralImageCandidateCount = 1 | 3;
/** Admission uses the full per-image ceiling, never an optimistic estimate or a larger allowance. */
export function generalImageCandidateCostFits(count: GeneralImageCandidateCount, ceiling: number | null | undefined, remaining: number): boolean {
  return Number.isSafeInteger(ceiling) && ceiling! > 0 && Number.isSafeInteger(remaining) && remaining >= count * ceiling!;
}
