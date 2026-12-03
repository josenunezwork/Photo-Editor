import { expect, it } from 'vitest';
import { coreFlowCensusCases, measureAskMarkReplaceReachability } from './guardCensusCoreFlow';

it('counts one floor-scoped scuff case and checks the sibling product detail', async () => {
  const cases = coreFlowCensusCases.filter(item => item.id === 'coreflow/floor-scoped-scuff-custom-kind');
  expect(cases).toHaveLength(1);
  expect(coreFlowCensusCases).toHaveLength(4);
  const [item] = cases;
  expect(item).toMatchObject({ bank: 'oracle', expected: true });
  await expect(item!.run()).resolves.toEqual({
    allowed: true,
    detail: {
      floorPrimaryKind: 'custom', floorInstanceKinds: ['custom', 'custom'],
      siblingKind: 'product-subpart', siblingProtected: true,
    },
  });
});

it('reaches markReplace through createGeneralImageProgramWorkerSources and buildAskMarkReplaceContext', async () => {
  const result = await measureAskMarkReplaceReachability();
  expect(result.reached).toBeGreaterThan(0);
  expect(result.substrateSource).not.toBeNull();
  expect(result.substrateSource).not.toBe('none');

  const control = coreFlowCensusCases.find(item => item.id === 'coreflow/ask-mark-replace-reachability');
  expect(control).toBeDefined();
  const outcome = await control!.run();
  expect(outcome.allowed).toBe(true);
});
