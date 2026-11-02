import { digestGeneralImageMethodDefinition, parseStoredGeneralImageMethodVersion } from '@/lib/automation/generalImage/methodProtocol';
import { parseStoredGeneralImageMethodRegionPreparationSummary } from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import { parseStoredGeneralImageMethodQualification } from '@/lib/automation/generalImage/methodQualification';
import { GENERAL_IMAGE_METHOD_SUPPORT_SET_SCHEMA, GENERAL_IMAGE_METHOD_SUPPORT_SET_REVISION, type GeneralImageMethodSupportSetGroupProof, type GeneralImageMethodSupportSetRegionLineage } from '@/lib/automation/generalImage/methodSupportSetPreparationTypes';
import type { GeneralImageMethodDefinition, GeneralImageMethodEvidence } from '@/lib/automation/generalImage/methodTypes';

/** Structural fixtures are inert; callers explicitly issue proof only when exercising trusted host save boundaries. */
export async function createGeneralImageSupportSetFixture(counts: readonly number[] = [2, 1], target: 'inside' | 'outside' = 'outside') {
  const model = { modelId: 'sam-3', checkpointSha256: 'a'.repeat(64), executionRevision: 'sam-fixed-1' };
  const definition = { schema: 'general-image-method-v5', name: 'Grouped source edit', purpose: 'Edit complete semantic groups', appliesWhen: 'Each named group can be located completely', excludes: '', guidance: 'Preserve original alpha and protected pixels.', parameters: [], referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' }, regionPreparation: { kind: 'sam-support-set', model, target, groups: counts.map((count, index) => ({ name: `group${index + 1}`, queryParts: [{ kind: 'literal', text: `object ${index + 1}` }], matches: count === 1 ? 'exactly-one' : 'all-complete' })) } } satisfies GeneralImageMethodDefinition;
  const version = parseStoredGeneralImageMethodVersion({ methodId: 'support-set-method', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null, definition, provenance: { model: 'test', route: 'repair' } });
  if (!version) throw new Error('Invalid support-set method fixture.');
  let instances = 0, operations = 0, regions = 0;
  const lineage = (id: string): GeneralImageMethodSupportSetRegionLineage => ({ id, version: 1, maskSha256: 'b'.repeat(64) });
  const groups: GeneralImageMethodSupportSetGroupProof[] = counts.map((count, index) => {
    const preAdmitInstances = instances, operationsBefore = operations, preAdmitRegions = regions;
    const nativeRegions = Array.from({ length: count }, (_value, native) => lineage(`native_${index}_${native}`));
    const union = count > 1 ? 1 : 0;
    instances += count; operations += 1 + union; regions += count + union;
    return { name: `group${index + 1}`, query: `object ${index + 1}`, matches: count === 1 ? 'exactly-one' : 'all-complete', matchedCount: count, returnedCount: count, hasMore: false, nativeRegions, region: union ? lineage(`union_${index}`) : nativeRegions[0]!, preAdmitInstances, cumulativeInstances: instances, operationsBefore, cumulativeOperations: operations, preAdmitRegions, cumulativeRegions: regions };
  });
  const combinedRegion = groups.length > 1 ? lineage('combined') : groups[0]!.region;
  if (groups.length > 1) { operations++; regions++; }
  const supportRegion = target === 'outside' ? lineage('outside') : combinedRegion;
  if (target === 'outside') { operations++; regions++; }
  const summary = parseStoredGeneralImageMethodRegionPreparationSummary({ methodContentDigest: version.contentDigest, originalInvocationDigest: 'd'.repeat(64), resolvedInvocationDigest: 'e'.repeat(64), sourceDigest: 'c'.repeat(64), sourceSha256: 'c'.repeat(64), protectionDigest: null, effectiveMaskSha256: 'f'.repeat(64), model, completedOperations: operations, proofRevision: 'sam-support-set-v1', target, groups, combinedRegion, supportRegion, logicalOperations: operations, logicalRegions: regions, registeredRegions: regions, chargedRegionOperations: operations, supportOrigin: 'computed', originPreparationId: 'prepared_support_set', supportKey: '1'.repeat(64) });
  if (summary?.proofRevision !== 'sam-support-set-v1') throw new Error('Invalid support-set summary fixture.');
  const qualification = parseStoredGeneralImageMethodQualification({ schema: 'general-image-method-qualification-v1', methodContentDigest: version.contentDigest, serviceContextDigest: null, scopeDigest: '2'.repeat(64), sourceDigest: summary.sourceDigest, candidateDigest: '3'.repeat(64), preparation: structuredClone(summary), basis: 'human', expertReceipt: null });
  if (!qualification) throw new Error('Invalid support-set qualification fixture.');
  const evidence = { basis: 'human', requirementCount: 1, sourceDigest: summary.sourceDigest, preparation: summary, qualification } satisfies GeneralImageMethodEvidence;
  const capability = { version: GENERAL_IMAGE_METHOD_SUPPORT_SET_SCHEMA, executionRevision: GENERAL_IMAGE_METHOD_SUPPORT_SET_REVISION, ready: true, models: [structuredClone(model)] };
  return { version, summary, qualification, evidence, capability };
}
