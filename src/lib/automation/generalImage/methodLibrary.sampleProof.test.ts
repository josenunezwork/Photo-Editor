import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runImageMethodTransaction, saveProject } from '@/lib/library/libraryDb';
import { createProjectMethodReader, deleteProjectMethod, listProjectMethods, readProjectMethods, saveProjectMethod, saveProjectRecipeMethod } from './methodLibrary';
import { sampleTestProof, sampleTestVersion } from './methodSampleTestFixtures';
import { editMethodVersion, methodVersionView } from './methodVersionModel';
import { runMethodSampleTrial, type MethodSampleProof } from './methodSampleProof';
import { GENERAL_IMAGE_METHOD_LIMITS, type GeneralImageMethodVersion } from './methodTypes';
import { METHOD_MODEL_COPY } from './methodModelCopy';
import { digestGeneralImageMethodDefinition } from './methodProtocol';
import { buildMethodCapabilityBindingFromSaved } from './methodRecipeProtocol';
import {
  buildSavedCapability,
  CAPABILITY_PROOF_SCHEMA,
  CAPABILITY_RUNTIME_DIGEST,
  computeCapabilityOutputDigest,
  computeCapabilityPhotoDigest,
  computeCapabilityTaskDigest,
  finalizeCapabilityProof,
} from './capability/capabilityProof';
import { CAPABILITY_RUNTIME_ID, CAPABILITY_STD_REVISION, CAPABILITY_VERDICT_REASONS, computeCapabilitySourceDigest } from './capability/capabilityProtocol';
import { openNodeCapabilitySandbox } from '@/../scripts/catalogue/capabilityNodeSandbox';

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  await saveProject({ id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: [] });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
async function ready() { const result = await listProjectMethods('project'); if (result.status !== 'ready') throw new Error(JSON.stringify(result)); return result; }
const rows = () => runImageMethodTransaction('project', 'readonly', (_incarnation, values) => values);

it('saves the exact proven version, reads it back and reruns without issuing fresh save authority', async () => {
  const { context, proof, sources } = await sampleTestProof(await sampleTestVersion());
  const initial = await ready();
  expect(await saveProjectRecipeMethod('project', initial.fence, context, proof, () => true)).toEqual({ status: 'saved' });
  const loaded = await ready();
  expect(loaded.methods).toEqual([context.version]);
  expect(loaded.evidence[0]!.summary.sampleProof).toEqual(proof);
  expect(loaded.selectedEvidence).toEqual([]);
  const storedProof = loaded.evidence[0]!.summary.sampleProof!;
  expect(await saveProjectRecipeMethod('project', loaded.fence, context, storedProof, () => true)).toEqual({ status: 'invalid' });
  expect((await runMethodSampleTrial(loaded.methods[0]!, context.samples[0]!, sources[0]!))?.result.status).toBe('checks-passed');
});

it('reuses the verified Look only while the current method rows and project fence match', async () => {
  const { context, proof } = await sampleTestProof(await sampleTestVersion());
  const initial = await ready();
  expect(await saveProjectRecipeMethod('project', initial.fence, context, proof, () => true)).toEqual({ status: 'saved' });
  const read = createProjectMethodReader();
  const verified = await read('project');
  expect(verified.status).toBe('ready');
  expect(await read('project')).toBe(verified);
  await runImageMethodTransaction('project', 'readwrite', (_incarnation, values, store) => {
    const row = values.find((value): value is { version: GeneralImageMethodVersion } =>
      !!value && typeof value === 'object' && 'version' in value);
    if (!row) throw new Error('Missing saved Look');
    store.put({ ...row, evidenceDigest: '0'.repeat(64) });
  });
  expect(await read('project')).toMatchObject({ status: 'ready', methods: [], evidence: [], unreadableMethodIds: ['studio'] });
});

it('storage-proof guard refuses a copied proof without writing a row', async () => {
  const { context, proof } = await sampleTestProof(await sampleTestVersion());
  const initial = await ready(), before = await rows();
  const copied: MethodSampleProof = JSON.parse(JSON.stringify(proof));
  expect(await saveProjectRecipeMethod('project', initial.fence, context, copied, () => true)).toEqual({ status: 'invalid' });
  expect(await rows()).toEqual(before);
});

it.each(['parameter', 'sample', 'version'] as const)('Save refuses stale %s proof and does not write', async change => {
  const { context, proof } = await sampleTestProof(await sampleTestVersion());
  const changed = change === 'parameter' ? { ...context, parameters: { margin: 0.15 } }
    : change === 'sample' ? { ...context, samples: [{ ...context.samples[0]!, revision: '2' }, ...context.samples.slice(1)] }
      : { ...context, version: { ...context.version, version: 2, parentDigest: context.version.contentDigest } };
  const initial = await ready(), before = await rows();
  expect(await saveProjectRecipeMethod('project', initial.fence, changed, proof, () => true)).toEqual({ status: 'invalid' });
  expect(await rows()).toEqual(before);
});

it('requires a local proof even if an old single-sample evidence envelope is supplied', async () => {
  const version = await sampleTestVersion(), initial = await ready();
  expect(await saveProjectMethod('project', initial.fence, version, () => true, { basis: 'human', requirementCount: 1 })).toEqual({ status: 'invalid' });
});

it('creates separately proven successor versions, prunes only the oldest unreferenced version, and respects protected versions', async () => {
  const first = await sampleTestVersion(), history: GeneralImageMethodVersion[] = [];
  let version = first;
  const limit = GENERAL_IMAGE_METHOD_LIMITS.projectVersions;
  const numbers = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => from + index);
  for (let index = 0; index < limit; index++) {
    const { context, proof } = await sampleTestProof(version);
    const list = await ready(), before = await rows();
    expect(await saveProjectRecipeMethod('project', list.fence, context, proof, () => true)).toEqual({ status: 'saved' });
    history.push(version);
    const after = await rows();
    expect(after.filter(row => before.some(b => JSON.stringify(b) === JSON.stringify(row)))).toHaveLength(before.length);
    expect((await methodVersionView(context, proof, history)).canSave).toBe(false);
    expect((await methodVersionView(context, proof, history)).saved).toBe(true);
    const next = await editMethodVersion(version, history, { parameters: { margin: 0.101 + index * 0.003 } });
    if (!next) throw new Error('Missing successor');
    expect(next.parentDigest).toBe(version.contentDigest);
    version = next;
  }
  expect((await ready()).methods.map(v => v.version).sort((a, b) => a - b)).toEqual(numbers(1, limit));

  // Saving the next version when the caller says none is in use prunes v1 and retains the rest.
  const v4Proof = await sampleTestProof(version);
  expect((await methodVersionView(v4Proof.context, v4Proof.proof, history)).canSave).toBe(true);
  expect(await saveProjectRecipeMethod('project', (await ready()).fence, v4Proof.context, v4Proof.proof, () => true, {
    protectedContentDigests: [],
  })).toEqual({ status: 'saved' });
  const afterV4 = (await ready()).methods.slice().sort((a, b) => a.version - b.version);
  expect(afterV4.map(v => v.version)).toEqual(numbers(2, limit + 1));
  const v2 = afterV4[0]!;
  const v4 = afterV4.at(-1)!;

  // Saving the next while v2 is protected (e.g. referenced by a staged job or kept photo Undo) skips v2 and prunes v3.
  const v5 = await editMethodVersion(v4, afterV4, { parameters: { margin: 0.15 } });
  if (!v5) throw new Error('Missing v5');
  const v5Proof = await sampleTestProof(v5);
  expect((await methodVersionView(v5Proof.context, v5Proof.proof, afterV4, { protectedContentDigests: [v2.contentDigest] })).canSave).toBe(true);
  expect(await saveProjectRecipeMethod('project', (await ready()).fence, v5Proof.context, v5Proof.proof, () => true, {
    protectedContentDigests: [v2.contentDigest],
  })).toEqual({ status: 'saved' });
  const afterV5 = (await ready()).methods.slice().sort((a, b) => a.version - b.version);
  expect(afterV5.map(v => v.version)).toEqual([2, ...numbers(4, limit + 2)]);
  const v5Saved = afterV5.at(-1)!;

  // Saving the next when every other stored version is protected (and the newest is parentDigest) fails closed with quota and deletes nothing.
  const v6 = await editMethodVersion(v5Saved, afterV5, { parameters: { margin: 0.16 } });
  if (!v6) throw new Error('Missing v6');
  const v6Proof = await sampleTestProof(v6);
  const allProtected = afterV5.slice(0, -1).map(v => v.contentDigest);
  const v6View = await methodVersionView(v6Proof.context, v6Proof.proof, afterV5, { protectedContentDigests: allProtected });
  expect(v6View.canSave).toBe(false);
  expect(v6View.message).toBe(METHOD_MODEL_COPY.versionLimit);
  expect(await saveProjectRecipeMethod('project', (await ready()).fence, v6Proof.context, v6Proof.proof, () => true, {
    protectedContentDigests: allProtected,
  })).toEqual({ status: 'quota' });
  expect((await ready()).methods.map(v => v.version).sort((a, b) => a - b)).toEqual(afterV5.map(v => v.version));

  const { context } = await sampleTestProof(first);
  expect((await methodVersionView(context, null, history)).message).toBe(METHOD_MODEL_COPY.needsProof);
});

it('detects tampered stored trial identity and refuses a later write', async () => {
  const { context, proof } = await sampleTestProof(await sampleTestVersion());
  const initial = await ready();
  await saveProjectRecipeMethod('project', initial.fence, context, proof, () => true);
  await runImageMethodTransaction('project', 'readwrite', (_id, values, store) => {
    const row = structuredClone(values.find(v => (v as { version?: unknown }).version)) as { evidence: { sampleProof: MethodSampleProof } };
    Object.assign(row.evidence.sampleProof.trials[0]!.sample, { revision: 'changed' });
    store.put(row);
  });
  expect(await listProjectMethods('project')).toMatchObject({ status: 'ready', methods: [], evidence: [], unreadableMethodIds: ['studio'] });
  expect(await saveProjectRecipeMethod('project', initial.fence, context, proof, () => true)).toEqual({ status: 'corrupt' });
});

it('rechecks authorization in the storage transaction', async () => {
  const { context, proof } = await sampleTestProof(await sampleTestVersion());
  const initial = await ready(), before = await rows();
  expect(await saveProjectRecipeMethod('project', initial.fence, context, proof, () => false)).toEqual({ status: 'stale' });
  expect(await rows()).toEqual(before);
});

it('refuses selection changes made while Save is awaiting digests', async () => {
  const { context, proof } = await sampleTestProof(await sampleTestVersion());
  const initial = await ready(), before = await rows();
  const pending = saveProjectRecipeMethod('project', initial.fence, context, proof, () => true);
  Object.assign(context.samples[0]!, { revision: '2' });
  expect(await pending).toEqual({ status: 'stale' });
  expect(await rows()).toEqual(before);
});

it('refuses a selection changed by the final authorization callback', async () => {
  const { context, proof } = await sampleTestProof(await sampleTestVersion());
  const initial = await ready(), before = await rows();
  expect(await saveProjectRecipeMethod('project', initial.fence, context, proof, () => {
    Object.assign(context.samples[0]!, { revision: '2' }); return true;
  })).toEqual({ status: 'stale' });
  expect(await rows()).toEqual(before);
});

it('stores additive source-project and bounded sample-preview metadata, refuses unsafe URLs, and deletes cleanly', async () => {
  const { context, proof } = await sampleTestProof(await sampleTestVersion());
  const initial = await ready(), before = await rows();
  const samplePreviewDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  expect(await saveProjectRecipeMethod('project', initial.fence, context, proof, () => true, {
    sourceProjectName: '   ',
  })).toEqual({ status: 'invalid' });
  expect(await saveProjectRecipeMethod('project', initial.fence, context, proof, () => true, {
    samplePreviewDataUrl: 'https://example.invalid/sample.png',
  })).toEqual({ status: 'invalid' });
  expect(await rows()).toEqual(before);

  expect(await saveProjectRecipeMethod('project', initial.fence, context, proof, () => true, {
    sourceProjectName: 'Mailboxes Catalogue',
    samplePreviewDataUrl,
  })).toEqual({ status: 'saved' });
  const loaded = await readProjectMethods('project');
  if (loaded.status !== 'ready') throw new Error(JSON.stringify(loaded));
  expect(loaded.recipeMeta).toEqual([{
    methodId: context.version.methodId,
    contentDigest: context.version.contentDigest,
    sourceProjectName: 'Mailboxes Catalogue',
    samplePreviewDataUrl,
  }]);
  expect(await deleteProjectMethod('project', loaded.fence, context.version.methodId, context.version.contentDigest)).toEqual({ status: 'deleted' });
});

it('requires proven capabilityProofs when saving a look with capabilities, stores verification bundles, and detects tampering', async () => {
  const verdictSource = 'function run(photo, std, summary) { const o = std.u8(2); o[0] = 1; o[1] = 0; return o; }';
  const limits = { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 2_000_000, maxMilliseconds: 250 };
  const makePhoto = (fill: number) => {
    const rgba = new Uint8Array(16 * 16 * 4);
    for (let i = 0; i < 16 * 16; i++) { rgba[i * 4] = fill; rgba[i * 4 + 1] = fill; rgba[i * 4 + 2] = fill; rgba[i * 4 + 3] = 255; }
    return { width: 16, height: 16, rgba };
  };
  const samplePhotos = [makePhoto(240), makePhoto(20)];
  const heldOutPhotos = [makePhoto(230), makePhoto(180), makePhoto(120), makePhoto(15)];
  const sampleDigests = samplePhotos.map(computeCapabilityPhotoDigest);
  const heldOutDigests = heldOutPhotos.map(computeCapabilityPhotoDigest);
  const passOutputDigest = computeCapabilityOutputDigest({ kind: 'verdict', pass: true, reasonCode: 0, reasonText: CAPABILITY_VERDICT_REASONS[0] });
  const failOutputDigest = computeCapabilityOutputDigest({ kind: 'verdict', pass: false, reasonCode: 4, reasonText: CAPABILITY_VERDICT_REASONS[4] });
  const taskDigest = computeCapabilityTaskDigest({
    taskKind: 'verdict',
    outputKind: 'verdict',
    stage: 'pre-check',
    thresholdPolicyName: null,
    samples: [
      { photoDigest: sampleDigests[0]!, width: 16, height: 16, expected: { kind: 'verdict', pass: true } },
      { photoDigest: sampleDigests[1]!, width: 16, height: 16, expected: { kind: 'verdict', pass: false, allowedReasonCodes: [4] } },
    ],
    heldOut: [
      { photoDigest: heldOutDigests[0]!, width: 16, height: 16, expected: { kind: 'verdict', pass: true } },
      { photoDigest: heldOutDigests[1]!, width: 16, height: 16, expected: { kind: 'verdict', pass: true } },
      { photoDigest: heldOutDigests[2]!, width: 16, height: 16, expected: { kind: 'verdict', pass: true } },
      { photoDigest: heldOutDigests[3]!, width: 16, height: 16, expected: { kind: 'verdict', pass: false, allowedReasonCodes: [4] } },
    ],
  });
  const sourceDigest = computeCapabilitySourceDigest({
    runtime: CAPABILITY_RUNTIME_ID,
    stdRevision: CAPABILITY_STD_REVISION,
    source: verdictSource,
  });
  const capProof = finalizeCapabilityProof({
    schema: CAPABILITY_PROOF_SCHEMA,
    languageVersion: CAPABILITY_RUNTIME_ID,
    stdRevision: CAPABILITY_STD_REVISION,
    runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
    taskDigest,
    taskKind: 'verdict',
    outputKind: 'verdict',
    inputKind: 'photo-rgba8',
    stage: 'pre-check',
    thresholdPolicyName: null,
    limits,
    sourceDigest,
    setSummaryDigest: null,
    status: 'proven',
    attemptsUsed: 1,
    distinctHeldOut: 4,
    samplePhotoDigests: sampleDigests,
    heldOutPhotoDigests: heldOutDigests,
    samples: [
      { photoId: 'doc-s0', photoDigest: sampleDigests[0]!, width: 16, height: 16, passed: true, score: { kind: 'verdict', passed: true, actualPass: true, expectedPass: true, reasonCode: 0, failureReason: null }, fuelUsed: 100, usedBytes: 2, outputDigest: passOutputDigest },
      { photoId: 'doc-s1', photoDigest: sampleDigests[1]!, width: 16, height: 16, passed: true, score: { kind: 'verdict', passed: true, actualPass: false, expectedPass: false, reasonCode: 4, failureReason: null }, fuelUsed: 100, usedBytes: 2, outputDigest: failOutputDigest },
    ],
    heldOut: [
      { photoId: 'doc-h0', photoDigest: heldOutDigests[0]!, width: 16, height: 16, passed: true, lookAlike: false, score: { kind: 'verdict', passed: true, actualPass: true, expectedPass: true, reasonCode: 0, failureReason: null }, fuelUsed: 100, usedBytes: 2, outputDigest: passOutputDigest },
      { photoId: 'doc-h1', photoDigest: heldOutDigests[1]!, width: 16, height: 16, passed: true, lookAlike: false, score: { kind: 'verdict', passed: true, actualPass: true, expectedPass: true, reasonCode: 0, failureReason: null }, fuelUsed: 100, usedBytes: 2, outputDigest: passOutputDigest },
      { photoId: 'doc-h2', photoDigest: heldOutDigests[2]!, width: 16, height: 16, passed: true, lookAlike: false, score: { kind: 'verdict', passed: true, actualPass: true, expectedPass: true, reasonCode: 0, failureReason: null }, fuelUsed: 100, usedBytes: 2, outputDigest: passOutputDigest },
      { photoId: 'doc-h3', photoDigest: heldOutDigests[3]!, width: 16, height: 16, passed: true, lookAlike: false, score: { kind: 'verdict', passed: true, actualPass: false, expectedPass: false, reasonCode: 4, failureReason: null }, fuelUsed: 100, usedBytes: 2, outputDigest: failOutputDigest },
    ],
  });
  const savedCap = buildSavedCapability({ source: verdictSource, proof: capProof });
  const binding = await buildMethodCapabilityBindingFromSaved(savedCap, {
    capabilityId: 'cap-room-triage',
    name: 'Hold room scenes',
    sentence: 'Hold full-room installation photographs for review.',
  });

  const baseVersion = await sampleTestVersion();
  if (baseVersion.definition.schema !== 'general-image-method-v6') throw new Error('Expected v6');
  const defWithCap = {
    ...baseVersion.definition,
    artifact: { ...baseVersion.definition.artifact, capabilities: [binding] },
  };
  const versionWithCap = {
    ...baseVersion,
    definition: defWithCap,
    contentDigest: await digestGeneralImageMethodDefinition(defWithCap),
  };
  const { context, proof } = await sampleTestProof(versionWithCap, 3, {
    openCapabilitySandbox: def => openNodeCapabilitySandbox(def),
  });
  const initial = await ready();

  // Saving a look with capabilities MUST fail closed when capabilityProofs are missing.
  expect(await saveProjectRecipeMethod('project', initial.fence, context, proof, () => true)).toEqual({ status: 'invalid' });

  const bundle = {
    task: { kind: 'verdict' as const, capabilityId: 'cap-room-triage', name: 'Hold room scenes' },
    sampleBindings: [
      { documentRefId: 'doc-s0', expected: { kind: 'verdict' as const, pass: true } },
      { documentRefId: 'doc-s1', expected: { kind: 'verdict' as const, pass: false, allowedReasonCodes: [4] } },
    ],
    heldOutBindings: [
      { documentRefId: 'doc-h0', expected: { kind: 'verdict' as const, pass: true } },
      { documentRefId: 'doc-h1', expected: { kind: 'verdict' as const, pass: true } },
      { documentRefId: 'doc-h2', expected: { kind: 'verdict' as const, pass: true } },
      { documentRefId: 'doc-h3', expected: { kind: 'verdict' as const, pass: false, allowedReasonCodes: [4] } },
    ],
  };

  expect(await saveProjectRecipeMethod('project', initial.fence, context, proof, () => true, {
    capabilityProofs: { 'cap-room-triage': savedCap },
    capabilityVerificationBundles: { 'cap-room-triage': bundle },
    savedAt: 1_700_000_000_000,
    capabilityUpdatedAt: { 'cap-room-triage': 1_700_000_000_123 },
  })).toEqual({ status: 'saved' });

  const loaded = await ready();
  expect(loaded.methods[0]?.contentDigest).toBe(versionWithCap.contentDigest);
  expect(loaded.evidence[0]?.summary.capabilityProofs?.['cap-room-triage']?.proof.proofDigest).toBe(savedCap.proof.proofDigest);
  expect(loaded.recipeMeta?.[0]?.capabilityVerificationBundles?.['cap-room-triage']).toEqual(bundle);
  expect(loaded.recipeMeta?.[0]?.savedAt).toBe(1_700_000_000_000);
  expect(loaded.recipeMeta?.[0]?.capabilityUpdatedAt).toEqual({ 'cap-room-triage': 1_700_000_000_123 });

  // Orphan capabilityUpdatedAt keys or negative savedAt are rejected fail-closed.
  const storedRaw = (await rows()).find(v => (v as { version?: unknown }).version) as { evidenceDigest?: string };
  expect(typeof storedRaw.evidenceDigest).toBe('string');
  const nextVer = await editMethodVersion(versionWithCap, [versionWithCap], { parameters: { margin: 0.12 } });
  if (!nextVer) throw new Error('Expected successor');
  const nextSample = await sampleTestProof(nextVer, 3, { openCapabilitySandbox: def => openNodeCapabilitySandbox(def) });
  expect(await saveProjectRecipeMethod('project', loaded.fence, nextSample.context, nextSample.proof, () => true, {
    capabilityProofs: { 'cap-room-triage': savedCap },
    savedAt: -1,
  })).toEqual({ status: 'invalid' });
  expect(await saveProjectRecipeMethod('project', loaded.fence, nextSample.context, nextSample.proof, () => true, {
    capabilityProofs: { 'cap-room-triage': savedCap },
    capabilityUpdatedAt: { 'cap-nonexistent': 1_700_000_000_000 },
  })).toEqual({ status: 'invalid' });

  // Tampering with stored capability proof leaves the look out, named as unreadable.
  await runImageMethodTransaction('project', 'readwrite', (_id, values, store) => {
    const row = structuredClone(values.find(v => (v as { version?: unknown }).version)) as {
      evidence: { capabilityProofs: Record<string, { source: string }> };
    };
    row.evidence.capabilityProofs['cap-room-triage']!.source = 'function run(p,s,u){return s.u8(2);}';
    store.put(row);
  });
  expect(await listProjectMethods('project')).toMatchObject({ status: 'ready', methods: [], evidence: [], unreadableMethodIds: ['studio'] });
});
