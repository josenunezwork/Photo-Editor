import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import type { CreativeDocumentBuildResultV1, CreativeWholePhotoContinuationDocumentInputV1 } from './creativeSessionTypes';
import { buildCreativeTypedCandidateDocumentV1 } from './candidateDerivationDirectionsV1';

/** Replace only an exactly witnessed, base-only prior whole-photo treatment. */
export function buildCreativeWholePhotoContinuationDocumentV1(input: CreativeWholePhotoContinuationDocumentInputV1): CreativeDocumentBuildResultV1 {
  const { sourceDocument: source, currentDocument: current, expectedCurrentDocument: expected } = input;
  if (current.layers.length !== 1 || expected.layers.length !== 1) return { ok: false, code: 'unsupported-target' };
  if (source.id !== current.id || source.width !== current.width || source.height !== current.height
    || current.selection !== null || current.activeLayerId !== input.sourceLayerId
    || !Number.isSafeInteger(current.revision) || !Number.isSafeInteger(expected.revision)
    || expected.revision < source.revision || current.revision < expected.revision || current.revision > expected.revision + 1
    || JSON.stringify({ ...current, revision: 0 }) !== JSON.stringify({ ...expected, revision: 0 })
    || JSON.stringify(current.colorSettings) !== JSON.stringify(source.colorSettings)
    || JSON.stringify(current.embeddedColorProfile) !== JSON.stringify(source.embeddedColorProfile)) return { ok: false, code: 'stale-document' };
  const prior = buildCreativeTypedCandidateDocumentV1({ sourceDocument: source, sourceLayerId: input.sourceLayerId,
    treatment: input.priorTreatment, ownedEffectIds: input.priorOwnedEffectIds });
  if (!prior.ok) return prior;
  try {
    const budget = { maxDepth: 12, maxNodes: 4096, maxStringCodeUnits: 65_536, maxUtf8Bytes: 131_072 };
    if (canonicalStableJson(current.layers, budget) !== canonicalStableJson(prior.document.layers, budget)) return { ok: false, code: 'ownership-changed' };
  } catch { return { ok: false, code: 'ownership-changed' }; }
  const next = buildCreativeTypedCandidateDocumentV1({ sourceDocument: source, sourceLayerId: input.sourceLayerId,
    treatment: input.treatment, ownedEffectIds: input.ownedEffectIds });
  if (!next.ok) return next;
  const document = structuredClone(current);
  document.layers = next.document.layers;
  return { ...next, document };
}
