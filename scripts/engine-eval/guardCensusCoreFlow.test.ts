import { expect, it } from 'vitest';
import { coreFlowCensusCases, measureAskMarkReplaceReachability } from './guardCensusCoreFlow';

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
