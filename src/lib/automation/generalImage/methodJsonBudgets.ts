import type { CanonicalJsonBudget } from '@/lib/automation/core/canonicalJson';

/**
 * Single shared JSON size budgets for saved project looks (`general-image-method-v6`).
 *
 * Definition validation, invocation, portable file import/CLI intake, proof issuance, save, and
 * existing-version comparison all derive from this module so any look that validates under the
 * definition caps (up to 3 max-size approved margin marks plus a max-size replacement logo) can
 * always be proved, saved, and compared against stored versions.
 */
export const GENERAL_IMAGE_METHOD_DEFINITION_JSON_BUDGET: CanonicalJsonBudget = Object.freeze({
  maxDepth: 24,
  maxNodes: 12_000,
  maxStringCodeUnits: 185_000,
  maxUtf8Bytes: 200_000,
});

/** Explicit overhead added on top of the definition budget for version wrappers, parameters, and 3-5 sample witnesses. */
export const GENERAL_IMAGE_METHOD_PROOF_WITNESS_OVERHEAD = Object.freeze({
  maxNodes: 2_000,
  maxStringCodeUnits: 20_000,
  maxUtf8Bytes: 30_000,
});

export const GENERAL_IMAGE_METHOD_PROOF_JSON_BUDGET: CanonicalJsonBudget = Object.freeze({
  maxDepth: GENERAL_IMAGE_METHOD_DEFINITION_JSON_BUDGET.maxDepth,
  maxNodes: GENERAL_IMAGE_METHOD_DEFINITION_JSON_BUDGET.maxNodes + GENERAL_IMAGE_METHOD_PROOF_WITNESS_OVERHEAD.maxNodes,
  maxStringCodeUnits: GENERAL_IMAGE_METHOD_DEFINITION_JSON_BUDGET.maxStringCodeUnits + GENERAL_IMAGE_METHOD_PROOF_WITNESS_OVERHEAD.maxStringCodeUnits,
  maxUtf8Bytes: GENERAL_IMAGE_METHOD_DEFINITION_JSON_BUDGET.maxUtf8Bytes + GENERAL_IMAGE_METHOD_PROOF_WITNESS_OVERHEAD.maxUtf8Bytes,
});

/** Maximum UTF-8 byte length accepted for a portable JSON look file at both browser and CLI intake. */
export const GENERAL_IMAGE_METHOD_PORTABLE_FILE_MAX_BYTES = GENERAL_IMAGE_METHOD_DEFINITION_JSON_BUDGET.maxUtf8Bytes;
