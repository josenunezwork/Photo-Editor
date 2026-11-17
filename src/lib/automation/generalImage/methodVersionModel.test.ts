import { expect, it } from 'vitest';
import { sampleTestProof, sampleTestVersion } from './methodSampleTestFixtures';
import { editMethodVersion, methodVersionView } from './methodVersionModel';
import { METHOD_MODEL_COPY } from './methodModelCopy';

it('turns changed parameter values into validated defaults on a detached successor', async () => {
  const base = await sampleTestVersion(), before = structuredClone(base);
  const next = await editMethodVersion(base, [base], { parameters: { margin: 0.15 } });
  expect(next).toMatchObject({ methodId: base.methodId, version: 2, parentDigest: base.contentDigest, definition: { parameters: [{ default: 0.15 }] } });
  expect(base).toEqual(before);
  expect(next?.contentDigest).not.toBe(base.contentDigest);
  expect(await editMethodVersion(base, [base], { parameters: { margin: 999 } })).toBeNull();
  expect(await editMethodVersion(base, [base], { parameters: { unknown: true } })).toBeNull();
  expect(await editMethodVersion(base, [base], {})).toBeNull();
});
it('reports proven, stale and needed proof separately from measured checks', async () => {
  const { context, proof } = await sampleTestProof(await sampleTestVersion());
  expect(await methodVersionView(context, proof, [])).toMatchObject({ canSave: true, proofStatus: 'proven', message: METHOD_MODEL_COPY.proven, proofLimit: METHOD_MODEL_COPY.proofLimit });
  expect(await methodVersionView({ ...context, parameters: { margin: 0.15 } }, proof, [])).toMatchObject({ canSave: false, proofStatus: 'stale', message: METHOD_MODEL_COPY.staleProof });
  expect(await methodVersionView(context, null, [])).toMatchObject({ canSave: false, proofStatus: 'needed' });
});

it('keeps stored proof inspectable without offering an unauthorized save', async () => {
  const { context, proof } = await sampleTestProof(await sampleTestVersion());
  const reloaded = structuredClone(proof);
  expect(await methodVersionView(context, reloaded, [context.version])).toMatchObject({ canSave: false, saved: true, proofStatus: 'proven' });
  expect(await methodVersionView(context, reloaded, [])).toMatchObject({ canSave: false, saved: false, proofStatus: 'proven' });
});
