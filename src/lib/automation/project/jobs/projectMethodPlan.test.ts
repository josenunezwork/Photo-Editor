import { describe, expect, it } from 'vitest';
import { digestGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import { buildMethodCapabilityBinding } from '@/lib/automation/generalImage/methodRecipeProtocol';
import { CAPABILITY_RUNTIME_DIGEST } from '@/lib/automation/generalImage/capability/capabilityProof';
import { sampleTestProof, sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { methodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import type { LibraryProject } from '@/lib/library/types';
import { PROJECT_METHOD_COPY as COPY } from './projectMethodCopy';
import { createProjectMethodSubmission, requireCurrentProjectLook } from './projectMethodPlan';

describe('projectMethodPlan capability runtime staleness', () => {
  it('accepts a look with current capability runtimeDigest and throws staleLook when runtimeDigest changes', async () => {
    const base = await sampleTestVersion();
    if (base.definition.schema !== 'general-image-method-v6') throw new Error('Expected v6 look');
    const binding = await buildMethodCapabilityBinding({
      capabilityId: 'cap-verdict-room',
      name: 'Hold room scenes',
      sentence: 'Hold full-room photographs before applying the look.',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: 'pre-check',
      inputKind: 'photo-rgba8',
      outputKind: 'verdict',
      limits: { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 2_000_000, maxMilliseconds: 250 },
      source: 'function run(photo, std, summary) { const o = std.u8(2); o[0] = 1; o[1] = 0; return o; }',
      proofDigest: 'a'.repeat(64),
    });
    const currentDef = { ...base.definition, artifact: { ...base.definition.artifact, capabilities: [binding] } };
    const currentVersion = {
      ...base,
      definition: currentDef,
      contentDigest: await digestGeneralImageMethodDefinition(currentDef),
    };

    await expect(requireCurrentProjectLook(currentVersion)).resolves.toBeUndefined();
    await expect(
      requireCurrentProjectLook(currentVersion, { capabilityRuntimeDigest: 'f'.repeat(64) }),
    ).rejects.toThrow(COPY.staleLook);

    const staleBinding = await buildMethodCapabilityBinding({
      capabilityId: 'cap-verdict-room',
      name: 'Hold room scenes',
      sentence: 'Hold full-room photographs before applying the look.',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      runtimeDigest: '1'.repeat(64),
      stage: 'pre-check',
      inputKind: 'photo-rgba8',
      outputKind: 'verdict',
      limits: { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 2_000_000, maxMilliseconds: 250 },
      source: 'function run(photo, std, summary) { const o = std.u8(2); o[0] = 1; o[1] = 0; return o; }',
      proofDigest: 'a'.repeat(64),
    });
    const staleDef = { ...base.definition, artifact: { ...base.definition.artifact, capabilities: [staleBinding] } };
    const staleVersion = {
      ...base,
      definition: staleDef,
      contentDigest: await digestGeneralImageMethodDefinition(staleDef),
    };
    const { proof, sources } = await sampleTestProof(base);
    const project: LibraryProject = {
      id: 'project',
      name: 'Photos',
      createdAt: 1,
      updatedAt: 1,
      documents: sources.map((source, index) => ({
        thumbnail: null,
        id: source.identity,
        title: `Photo ${index}`,
        addedAt: 1,
        width: source.width,
        height: source.height,
        layerCount: 1,
        revisionAtAdd: 1,
        source: { kind: 'snapshot' as const, tileDocumentId: `head-${index}`, fidelity: 'editable' as const },
        versions: [],
      })),
    };
    const witnesses = await Promise.all(sources.map(source => methodSampleWitness(source.identity, source)));
    const staleProof = { ...proof, methodContentDigest: staleVersion.contentDigest };

    await expect(requireCurrentProjectLook(staleVersion)).rejects.toThrow(COPY.staleLook);
    await expect(createProjectMethodSubmission({
      dedupeKey: 'stale-cap',
      project,
      version: staleVersion,
      proof: staleProof,
      targets: witnesses.map((source, index) => ({ documentRefId: sources[index]!.identity, source: source! })),
    })).rejects.toThrow(COPY.staleLook);
  });
});
