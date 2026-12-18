/**
 * Which look counter a look at one result belongs to. Shared by the look writer and the count reader so their
 * counts can never drift apart.
 */
import type { LookCounterKeyV1 } from './recordEvents';
import type { ResultEvidenceV1 } from './resultEvidence';
import { fixSetDigestOf, type RunBindingV1 } from './recordStores';

/** The count a look at this result belongs to. Null when the result has no basis: never invent a counter. */
export async function lookCounterOf(
  evidence: Pick<ResultEvidenceV1, 'basis'>,
  binding: Pick<RunBindingV1, 'fixSetDigest'> | null,
): Promise<LookCounterKeyV1 | null> {
  if (evidence.basis === null) return null;
  const fixSetDigest = binding !== null ? binding.fixSetDigest : await fixSetDigestOf([]);
  return {
    lookContentDigest: evidence.basis.parts.look.lookContentDigest,
    codeDigest: evidence.basis.parts.code.implementationDigest,
    fixSetDigest,
  };
}
