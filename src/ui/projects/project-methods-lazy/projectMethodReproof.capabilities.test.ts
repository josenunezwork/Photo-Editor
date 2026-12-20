import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openNodeCapabilitySandbox } from '@/../scripts/catalogue/capabilityNodeSandbox';
import {
  CAPABILITY_PROOF_SCHEMA,
  CAPABILITY_RUNTIME_DIGEST,
  buildSavedCapability,
  computeCapabilityOutputDigest,
  computeCapabilityPhotoDigest,
  computeCapabilityTaskDigest,
  finalizeCapabilityProof,
} from '@/lib/automation/generalImage/capability/capabilityProof';
import {
  CAPABILITY_RUNTIME_ID,
  CAPABILITY_STD_REVISION,
  CAPABILITY_VERDICT_REASONS,
  computeCapabilitySourceDigest,
} from '@/lib/automation/generalImage/capability/capabilityProtocol';
import { buildMethodCapabilityBindingFromSaved } from '@/lib/automation/generalImage/methodRecipeProtocol';
import { digestGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import { sampleTestProof, sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { saveProject } from '@/lib/library/libraryDb';
import { readSavedProjectMethods, saveProvenProjectMethod } from './projectMethodFlow';
import { handBuiltMethodVersion } from './projectMethodHandBuilt';
import { prepareProjectLookReproof } from './projectMethodReproof';

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  await saveProject({ id: 'reproof-proj', name: 'Reproof Project', createdAt: 1, updatedAt: 1, documents: [] });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function makeStaleCapabilityLook() {
  const verdictSource = 'function run(photo, std, summary) { const o = std.u8(2); o[0] = 1; o[1] = 0; return o; }';
  const limits = { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 2_000_000, maxMilliseconds: 250 };
  const makePhoto = (fill: number) => {
    const rgba = new Uint8Array(16 * 16 * 4);
    for (let i = 0; i < 16 * 16; i++) {
      rgba[i * 4] = fill;
      rgba[i * 4 + 1] = fill;
      rgba[i * 4 + 2] = fill;
      rgba[i * 4 + 3] = 255;
    }
    return { width: 16, height: 16, rgba };
  };
  const sampleDigests = [makePhoto(240), makePhoto(20)].map(computeCapabilityPhotoDigest);
  const heldOutDigests = [makePhoto(230), makePhoto(180), makePhoto(120), makePhoto(15)].map(computeCapabilityPhotoDigest);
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

  const makeSavedCap = (runtimeDigest: string) => {
    const capProof = finalizeCapabilityProof({
      schema: CAPABILITY_PROOF_SCHEMA,
      languageVersion: CAPABILITY_RUNTIME_ID,
      stdRevision: CAPABILITY_STD_REVISION,
      runtimeDigest,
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
    return buildSavedCapability({ source: verdictSource, proof: capProof });
  };

  // Capability proved under an earlier editor's runtime digest.
  const oldSavedCap = makeSavedCap('f'.repeat(64));
  const currentSavedCap = makeSavedCap(CAPABILITY_RUNTIME_DIGEST);
  const staleBinding = await buildMethodCapabilityBindingFromSaved(oldSavedCap, {
    capabilityId: 'cap-room-triage',
    name: 'Hold room scenes',
    sentence: 'Hold full-room installation photographs for review.',
  });
  const currentBinding = await buildMethodCapabilityBindingFromSaved(currentSavedCap, {
    capabilityId: 'cap-room-triage',
    name: 'Hold room scenes',
    sentence: 'Hold full-room installation photographs for review.',
  });

  const base = await sampleTestVersion();
  if (base.definition.schema !== 'general-image-method-v6') throw new Error('Expected v6');
  const currentDef = { ...base.definition, artifact: { ...base.definition.artifact, capabilities: [currentBinding] } };
  const currentVersion = {
    ...base,
    definition: currentDef,
    contentDigest: await digestGeneralImageMethodDefinition(currentDef),
  };
  const { proof: currentProof } = await sampleTestProof(currentVersion, 3, {
    openCapabilitySandbox: def => openNodeCapabilitySandbox(def),
  });

  const staleDef = { ...base.definition, artifact: { ...base.definition.artifact, capabilities: [staleBinding] } };
  const staleVersion = {
    ...base,
    definition: staleDef,
    contentDigest: await digestGeneralImageMethodDefinition(staleDef),
  };
  const staleProof = { ...currentProof, methodContentDigest: staleVersion.contentDigest };

  return { oldSavedCap, currentSavedCap, staleVersion, staleProof };
}

describe('prepareProjectLookReproof with stale capability runtimeDigest', () => {
  // DEFECT: projectMethodReproof.ts:28-48, 76-103 refreshes `binding.runtimeDigest` to the
  // installed runtime digest on `reproof.next`, but returns `entry.capabilityProofs` unchanged
  // (still carrying the OLD `proof.runtimeDigest`). When the person proves `reproof.next` on samples
  // and clicks Save (`useProjectLookAuthoring.ts:836-851` -> `saveProvenProjectMethod`),
  // `verifyVersionCapabilityProofs` (`methodLibrary.ts:294`) rejects the mismatch and returns `'stale'`,
  // making it impossible to save the reproved Look.
  it.fails('reproving a stale Look with a bound capability produces a version that saveProvenProjectMethod can save', async () => {
    const { oldSavedCap, currentSavedCap, staleVersion, staleProof } = await makeStaleCapabilityLook();

    const staleEntry = {
      version: staleVersion,
      proof: staleProof,
      stale: true,
      capabilityProofs: { 'cap-room-triage': oldSavedCap },
    };
    const method = {
      methodId: staleVersion.methodId,
      name: staleVersion.definition.name,
      versions: [staleEntry],
    };

    const reproof = await prepareProjectLookReproof(method, staleEntry);
    expect(reproof?.next).not.toBeNull();
    if (reproof?.next?.definition.schema !== 'general-image-method-v6') throw new Error('Expected v6');
    expect(reproof.next.definition.artifact.capabilities?.[0]?.runtimeDigest).toBe(CAPABILITY_RUNTIME_DIGEST);

    // Control check: prove the rebound version on 3 samples.
    const nextAsV1 = { ...reproof.next, version: 1, parentDigest: null };
    const { context, proof } = await sampleTestProof(nextAsV1, 3, {
      openCapabilitySandbox: def => openNodeCapabilitySandbox(def),
    });

    // Using the capabilityProofs returned by prepareProjectLookReproof fails with 'stale' instead of 'saved'.
    const outcome = await saveProvenProjectMethod('reproof-proj', context, proof, {
      ...(reproof.capabilityProofs ? { capabilityProofs: reproof.capabilityProofs } : {}),
    });
    expect(currentSavedCap.proof.runtimeDigest).toBe(CAPABILITY_RUNTIME_DIGEST);
    expect(outcome).toBe('saved');
  }, 30_000);

  it('reproving a non-capability stale Look returns existing version when an identical current version is already saved', async () => {
    const current = await handBuiltMethodVersion({
      name: 'Studio',
      request: 'Frame each product',
      margin: 0.1,
      background: '#ffffff',
      shadow: 'keep',
      size: { width: 32, height: 32 },
    });
    const { context, proof } = await sampleTestProof(current);
    expect(await saveProvenProjectMethod('reproof-proj', context, proof)).toBe('saved');

    const stored = await readSavedProjectMethods('reproof-proj');
    const savedMethod = stored!.methods[0]!;
    const entry = savedMethod.versions[0]!;

    const retry = await prepareProjectLookReproof(savedMethod, entry);
    expect(retry?.next).toBeNull();
    expect(retry?.existing?.version.contentDigest).toBe(current.contentDigest);
  });
});
