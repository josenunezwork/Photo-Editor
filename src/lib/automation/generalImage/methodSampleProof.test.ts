import { describe, expect, it, vi } from 'vitest';
import { AUTOMATION_CORE_BUDGETS } from '@/lib/automation/core/budgets';
import { digestCanonicalJson } from '@/lib/automation/core/digest';
import { methodMeasurementView } from './methodSampleProof';

// A provider or future helper can report a metric that this host cannot measure.
describe('local method sample proof', () => {
  it('shows unknown and missing measurements as unavailable even when labelled pass', () => {
    expect(methodMeasurementView({ metric: 'semantic-quality', status: 'pass', value: 0 })).toMatchObject({ status: 'unavailable' });
    expect(methodMeasurementView({ metric: 'output-size', status: 'pass', value: null })).toMatchObject({ status: 'unavailable' });
  });
});

import { acceptMethodSampleTrial, createMethodSampleProof, isIssuedMethodSampleProof, methodSampleWitness, nameMethodSampleProof, parseStoredMethodSampleProof, runMethodSampleTrial, verifyMethodSampleProof } from './methodSampleProof';
import { sampleTestProof, sampleTestSources, sampleTestVersion } from './methodSampleTestFixtures';
import * as renderer from './methodLocalPixels';
import { digestGeneralImageMethodDefinition } from './methodProtocol';

it.each([3, 4, 5])('qualifies exactly %i source-bound accepted runner results', async count => {
  const { context, proof } = await sampleTestProof(await sampleTestVersion(), count);
  expect(await verifyMethodSampleProof(context.version, proof, context)).toBe(true);
  expect(isIssuedMethodSampleProof(proof)).toBe(true);
  expect(isIssuedMethodSampleProof(JSON.parse(JSON.stringify(proof)))).toBe(false);
  expect(parseStoredMethodSampleProof(JSON.parse(JSON.stringify(proof)))).toEqual(proof);
  expect(JSON.stringify(proof)).not.toMatch(/rgba|sourcePath|fileHandle/);
});

it('binds just a new name to the accepted photos and rejects unaccepted or changed plans', async () => {
  const { context, proof, trials, sources } = await sampleTestProof(await sampleTestVersion());
  const named = await nameMethodSampleProof(context, trials, '  Summer catalogue  ');
  if (!named) throw new Error('No proof for the new name');
  expect(named.context.version.definition).toEqual({ ...context.version.definition, name: 'Summer catalogue' });
  expect(named.context.version.contentDigest).not.toBe(context.version.contentDigest);
  expect(named.proof.trials.map(({ planDigest: _digest, ...rest }) => rest)).toEqual(proof.trials.map(({ planDigest: _digest, ...rest }) => rest));
  const rerun = await runMethodSampleTrial(named.context.version, context.samples[0]!, sources[0]!);
  expect(named.proof.trials[0]!.planDigest).toBe(rerun?.result.receipt.planDigest);
  expect(await verifyMethodSampleProof(named.context.version, named.proof, named.context)).toBe(true);
  expect(await verifyMethodSampleProof(named.context.version, proof)).toBe(false);
  expect(isIssuedMethodSampleProof(named.proof)).toBe(true);
  expect(await nameMethodSampleProof(context, trials, '   ')).toBeNull();
  const unaccepted = await runMethodSampleTrial(context.version, context.samples[0]!, sources[0]!);
  expect(await nameMethodSampleProof(context, [unaccepted!, ...trials.slice(1)], 'Another look')).toBeNull();
  const result = trials[0]!.result;
  if (result.status !== 'checks-passed') throw new Error('Missing candidate');
  Object.assign(result.candidate, { transform: { ...result.candidate.transform, scale: 100 } });
  expect(await nameMethodSampleProof(context, trials, 'Another look')).toBeNull();
});

it('hashes the issued proof and real sample receipts without a wire round trip', async () => {
  const { proof, trials } = await sampleTestProof(await sampleTestVersion());
  const payload = { proof, receipts: trials.map(trial => trial.result.receipt) };
  const budget = AUTOMATION_CORE_BUDGETS.parser;
  expect(await digestCanonicalJson(payload, budget)).toBe(await digestCanonicalJson(JSON.parse(JSON.stringify(payload)), budget));
});

it('requires every chosen sample to be accepted by the person and refuses copied trial objects', async () => {
  const { context, trials, sources } = await sampleTestProof(await sampleTestVersion());
  const unaccepted = await runMethodSampleTrial(context.version, context.samples[2]!, sources[2]!);
  expect(unaccepted).not.toBeNull();
  expect(await createMethodSampleProof(context, [trials[0]!, trials[1]!, unaccepted!])).toBeNull();
  expect(await acceptMethodSampleTrial({ ...trials[0]! })).toBe(false);
  expect(await createMethodSampleProof(context, trials.slice(0, 2))).toBeNull();
  expect(await createMethodSampleProof({ ...context, samples: [...context.samples, ...context.samples] }, [...trials, ...trials])).toBeNull();
});

it('gives a held sample its picture only when its checks were measured', async () => {
  const version = await sampleTestVersion();
  const [source] = await sampleTestSources(1);
  const witness = (await methodSampleWitness('sample-0', source!))!;
  const draw = renderer.renderLocalBackground;
  type Rendered = Awaited<ReturnType<typeof draw>>;
  const held = async (plant: (output: Rendered) => Rendered) => {
    const spy = vi.spyOn(renderer, 'renderLocalBackground').mockImplementationOnce(async options => plant(await draw(options)));
    const result = (await runMethodSampleTrial(version, witness, source!))!.result;
    spy.mockRestore();
    return { failures: result.receipt.failures, picture: result.status === 'needs-check' && !!result.draft };
  };
  expect(await held(output => ({ ...output, bodyAltered: true }))).toEqual({ failures: ['product-body-altered'], picture: false });
  // One row short: the size check is measured, and fails.
  expect(await held(output => ({ ...output, height: output.height - 1, rgba: output.rgba.slice(0, -4 * output.width), alpha: output.alpha.slice(0, -output.width) })))
    .toEqual({ failures: ['output-size:outside-method-threshold'], picture: true });
});

it('refuses changed candidate pixels, exact source revisions and repeated source bytes', async () => {
  const { context, sources, trials } = await sampleTestProof(await sampleTestVersion());
  const trial = await runMethodSampleTrial(context.version, context.samples[0]!, sources[0]!);
  if (!trial || trial.result.status !== 'checks-passed') throw new Error('Missing candidate');
  trial.result.candidate.preview.rgba[0] = 123;
  expect(await acceptMethodSampleTrial(trial)).toBe(false);
  expect(await runMethodSampleTrial(context.version, context.samples[0]!, { ...sources[0]!, revision: '2' })).toBeNull();
  const duplicate = { ...context.samples[1]!, originalByteDigest: context.samples[0]!.originalByteDigest };
  expect(await createMethodSampleProof({ ...context, samples: [context.samples[0]!, duplicate, context.samples[2]!] }, trials)).toBeNull();
});

it.each(['parameters', 'sample', 'target', 'reference', 'helper', 'check'] as const)('makes proof stale after changing %s', async change => {
  const { context, proof } = await sampleTestProof(await sampleTestVersion());
  if (change === 'parameters') {
    expect(await verifyMethodSampleProof(context.version, proof, { ...context, parameters: { margin: 0.15 } })).toBe(false);
  } else if (change === 'sample') {
    expect(await verifyMethodSampleProof(context.version, proof, { ...context, samples: [{ ...context.samples[0]!, revision: '2' }, ...context.samples.slice(1)] })).toBe(false);
  } else {
    const definition = structuredClone(context.version.definition);
    if (definition.artifact.kind !== 'recipe') throw new Error('Not local');
    const artifact = definition.artifact;
    if (change === 'target') Object.assign(artifact.targetProfile, { width: 61 });
    if (change === 'reference') Object.assign(artifact, { referenceProfileDigest: 'f'.repeat(64), targetProfile: { ...artifact.targetProfile, tone: { mode: 'reference', evidence: 'neutral-reference', linearRgb: [0.5, 0.5, 0.5], luminance: 0.5 } } });
    if (change === 'helper') Object.assign(artifact.helpers[0]!, { digest: 'f'.repeat(64) });
    if (change === 'check') Object.assign(artifact.checks[0]!, { digest: 'f'.repeat(64) });
    const version = { ...context.version, definition, contentDigest: await digestGeneralImageMethodDefinition(definition) };
    expect(await verifyMethodSampleProof(version, proof, { ...context, version })).toBe(false);
  }
});

it('does not qualify a missing required measurement or a forged pass', async () => {
  const { context, proof } = await sampleTestProof(await sampleTestVersion());
  const changed = structuredClone(proof);
  Object.assign(changed.trials[0]!.checks[0]!, { status: 'pass', value: null });
  expect(parseStoredMethodSampleProof(changed)).toBeNull();
  Object.assign(changed.trials[0]!.checks[0]!, { status: 'unavailable', reason: 'measurement-unavailable' });
  expect(await verifyMethodSampleProof(context.version, changed)).toBe(false);
});

it('rejects a changed editable plan even when the inspection pixels have not changed', async () => {
  const { context, sources } = await sampleTestProof(await sampleTestVersion());
  const trial = await runMethodSampleTrial(context.version, context.samples[0]!, sources[0]!);
  if (!trial || trial.result.status !== 'checks-passed') throw new Error('Missing candidate');
  Object.assign(trial.result.candidate.transform, { scale: 100 });
  expect(await acceptMethodSampleTrial(trial)).toBe(false);
});

it('binds markAction, enlargement, and marginAdjusted into planDigest on candidate validation', async () => {
  const { trials } = await sampleTestProof(await sampleTestVersion());
  const first = trials[0]!;
  if (first.result.status !== 'checks-passed') throw new Error('Missing candidate');
  expect(first.result.receipt.derived).toMatchObject({ enlargement: 1, marginAdjusted: false, markAction: 'none' });
  const { createMethodCandidateRecord, methodCandidatePayloadDigest, validateMethodCandidate } = await import('@/lib/automation/project/jobs/projectMethodCandidate');
  const { createProjectMethodSubmission } = await import('@/lib/automation/project/jobs/projectMethodPlan');
  const { context, proof } = await sampleTestProof(await sampleTestVersion());
  const project = {
    id: 'p',
    name: 'P',
    createdAt: 1,
    updatedAt: 1,
    documents: context.samples.map(s => ({
      id: s.id,
      title: s.id,
      width: s.width,
      height: s.height,
      layerCount: 1,
      thumbnail: null,
      addedAt: 1,
      source: { kind: 'snapshot' as const, tileDocumentId: s.id },
    })),
  };
  const submission = await createProjectMethodSubmission({
    dedupeKey: 'k',
    project,
    version: context.version,
    proof,
    targets: context.samples.map(s => ({ documentRefId: s.id, source: s })),
  });
  const [firstSource] = await sampleTestSources(1);
  const okTrial = await runMethodSampleTrial(context.version, context.samples[0]!, firstSource!);
  if (!okTrial || okTrial.result.status !== 'checks-passed') throw new Error('Missing candidate');
  const record = await createMethodCandidateRecord('job-1', 0, okTrial.result);
  expect(await validateMethodCandidate(submission.plan, record)).toBe(true);
  for (const mutatedDerived of [
    { ...record.receipt.derived!, markAction: 'removed' as const },
    { ...record.receipt.derived!, enlargement: 1.25 },
    { ...record.receipt.derived!, marginAdjusted: true },
  ]) {
    const tamperedReceipt = { ...record.receipt, derived: mutatedDerived };
    const tampered = {
      ...record,
      receipt: tamperedReceipt,
      payloadDigest: await methodCandidatePayloadDigest(record.candidate, tamperedReceipt, record.nativePixels),
    };
    expect(await validateMethodCandidate(submission.plan, tampered)).toBe(false);
  }
});

import * as catalogModule from './methodLocalCatalog';
import { methodSampleTrialView } from './methodSampleProof';
import { METHOD_MODEL_COPY } from './methodModelCopy';
it('separates sample acceptance from checks and marks catalog changes stale without stranding stored evidence', async () => {
  const { context, proof, sources } = await sampleTestProof(await sampleTestVersion());
  const trial = await runMethodSampleTrial(context.version, context.samples[0]!, sources[0]!);
  expect(methodSampleTrialView(trial!)).toMatchObject({ accepted: false, canAccept: true, message: METHOD_MODEL_COPY.checksPassed });
  expect(await acceptMethodSampleTrial(trial!)).toBe(true);
  expect(methodSampleTrialView(trial!)).toMatchObject({ accepted: true });
  const catalog = await catalogModule.localMethodCatalog();
  const spy = vi.spyOn(catalogModule, 'localMethodCatalog').mockResolvedValue({ ...catalog, helpers: [] });
  try {
    expect(await verifyMethodSampleProof(context.version, proof, context)).toBe(false);
    expect(await verifyMethodSampleProof(context.version, proof)).toBe(true);
  } finally { spy.mockRestore(); }
});
