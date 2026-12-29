import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text, type Sha256Hex } from '@/lib/automation/core/digest';

/**
 * The fingerprint a caller states for a proposal when it asks for a release. The domain is written out here on purpose:
 * a mint that starts to accept digests of another domain must fail these tests.
 */
export function statedProposalFingerprint(family: string, proposal: unknown): Promise<Sha256Hex> {
  return sha256Text(
    canonicalStableJson({ family, proposal }, { maxDepth: 8, maxNodes: 256, maxStringCodeUnits: 8_192, maxUtf8Bytes: 32_768 }),
    { domain: 'gimpshop.proposal-strength-variant.v2' },
  );
}
