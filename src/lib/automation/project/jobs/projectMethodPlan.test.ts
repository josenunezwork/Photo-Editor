import { describe, expect, it } from 'vitest';
import { digestGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import {
  buildMethodCapabilityBinding,
  setMethodCapabilityBindingEnabled,
} from '@/lib/automation/generalImage/methodRecipeProtocol';
import { CAPABILITY_RUNTIME_DIGEST } from '@/lib/automation/generalImage/capability/capabilityProof';
import { sampleTestProof, sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { methodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import type { LibraryProject } from '@/lib/library/types';
import { PROJECT_METHOD_COPY as COPY } from './projectMethodCopy';
import {
  createProjectMethodSubmission,
  indexProjectMethodHeads,
  methodCapabilityBindingsSuperseded,
  projectMethodHeadCurrent,
  projectMethodHeadCurrentIndexed,
  requireCurrentProjectLook,
} from './projectMethodPlan';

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

  it('detects 0 -> 1, 1 -> 0, and enabled toggle transitions in methodCapabilityBindingsSuperseded while keeping 0 -> 0 false', async () => {
    const base = await sampleTestVersion();
    if (base.definition.schema !== 'general-image-method-v6') throw new Error('Expected v6');
    const stepOn = await buildMethodCapabilityBinding({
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
    const stepOff = await setMethodCapabilityBindingEnabled(stepOn, false);

    const v1NoCap = base;
    const v2NoCapDef = { ...base.definition, name: 'Renamed Without Steps' };
    const v2NoCap = {
      ...v1NoCap,
      version: 2,
      parentDigest: v1NoCap.contentDigest,
      definition: v2NoCapDef,
      contentDigest: await digestGeneralImageMethodDefinition(v2NoCapDef),
    };
    const v2WithCapDef = { ...base.definition, artifact: { ...base.definition.artifact, capabilities: [stepOn] } };
    const v2WithCap = {
      ...v1NoCap,
      version: 2,
      parentDigest: v1NoCap.contentDigest,
      definition: v2WithCapDef,
      contentDigest: await digestGeneralImageMethodDefinition(v2WithCapDef),
    };
    const v3DisabledDef = { ...base.definition, artifact: { ...base.definition.artifact, capabilities: [stepOff] } };
    const v3Disabled = {
      ...v2WithCap,
      version: 3,
      parentDigest: v2WithCap.contentDigest,
      definition: v3DisabledDef,
      contentDigest: await digestGeneralImageMethodDefinition(v3DisabledDef),
    };
    const v4RemovedDef = { ...base.definition };
    const v4Removed = {
      ...v3Disabled,
      version: 4,
      parentDigest: v3Disabled.contentDigest,
      definition: v4RemovedDef,
      contentDigest: await digestGeneralImageMethodDefinition(v4RemovedDef),
    };

    // 0 -> 0 is NOT a capability superseding change.
    expect(methodCapabilityBindingsSuperseded(v1NoCap, v2NoCap)).toBe(false);
    // 0 -> 1 marks earlier unkept results stale.
    expect(methodCapabilityBindingsSuperseded(v1NoCap, v2WithCap)).toBe(true);
    // enabled: true -> false marks earlier unkept results stale.
    expect(methodCapabilityBindingsSuperseded(v2WithCap, v3Disabled)).toBe(true);
    // 1 -> 0 marks earlier unkept results stale.
    expect(methodCapabilityBindingsSuperseded(v2WithCap, v4Removed)).toBe(true);
    expect(methodCapabilityBindingsSuperseded(v3Disabled, v4Removed)).toBe(true);
    // Same version never supersedes itself, and older version never supersedes newer.
    expect(methodCapabilityBindingsSuperseded(v2WithCap, v2WithCap)).toBe(false);
    expect(methodCapabilityBindingsSuperseded(v3Disabled, v2WithCap)).toBe(false);
  });
});

describe('projectMethodHeadCurrentIndexed', () => {
  it('answers exactly as projectMethodHeadCurrent, including repeated ids, placeholders and project replacement', () => {
    const documents = Array.from({ length: 40 }, (_, index) => ({
      id: `photo-${index % 30}`, title: 'Photo', width: 4, height: 4, layerCount: 1, addedAt: index, thumbnail: null,
      ...(index % 3 === 0 ? { revisionAtAdd: index } : {}),
      ...(index % 4 === 0 ? { versions: Array.from({ length: index % 5 }, (_, n) => ({ tileDocumentId: `v-${n}` })) } : {}),
      source: index % 7 === 0 ? { kind: 'placeholder' } : { kind: 'snapshot', tileDocumentId: `tile-${index % 6}`, fidelity: 'editable' },
    })) as unknown as LibraryProject['documents'];
    const project = { createdAt: 5, documents };
    const ids = [...new Set(documents.map(row => row.id)), 'absent'];
    const heads = [undefined, ...Array.from({ length: 24 }, (_, index) => ({
      headTileDocumentId: index % 5 === 4 ? null : `tile-${index % 6}`,
      revisionAtAdd: index % 2 ? null : index % 4 === 0 ? 0 : 3,
      versionCount: index % 3,
    }))];
    let checked = 0;
    for (const subject of [project, null, undefined]) {
      const index = indexProjectMethodHeads(subject);
      for (const createdAt of [undefined, 5, 6]) {
        for (const id of ids) {
          for (const head of heads) {
            expect(projectMethodHeadCurrentIndexed(index, createdAt, id, head), `${id} ${createdAt} ${JSON.stringify(head)}`)
              .toBe(projectMethodHeadCurrent(subject, createdAt, id, head));
            checked++;
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(2000);
    expect(projectMethodHeadCurrentIndexed(indexProjectMethodHeads(project), undefined, 'photo-0', undefined)).toBe(false);
    expect(projectMethodHeadCurrentIndexed(indexProjectMethodHeads(project), undefined, 'photo-12', undefined)).toBe(true);
  });
});
