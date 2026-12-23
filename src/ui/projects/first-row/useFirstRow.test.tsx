// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';
import { H, testEvidence } from '@/lib/automation/project/record/recordTestFixtures';
import { sampleOrder } from '@/lib/automation/project/record/sampleOrder';
import { waitForHook as waitFor } from '@/test/waitForHook';
import { useFirstRow } from './useFirstRow';

const targetIds = Array.from({ length: 40 }, (_, i) => `ref-${i.toString()}`);
const evidence = targetIds.map((refId, ordinal) => testEvidence({
  refId, ordinal, resultId: `method:job-1:${ordinal.toString()}`, resultClass: 'computed-with-taught-step', actedSteps: [{ stepId: 'step-1', stepDigest: H('7') }],
}));
const photos = new Map(targetIds.map(id => [id, { id }]));

it('plans another result in place of one kept or set aside before anyone looked at it, and keeps one already looked at', async () => {
  const order = await sampleOrder('job-1', targetIds.map((_, ordinal) => ordinal));
  // Both among the step's own checks, past the run's sample of 8.
  const unseen = order[10]!, seen = order[11]!;
  const ready = new Map(targetIds.map(id => [id, 'ready']));
  const none: ReadonlySet<string> = new Set();
  const { result, rerender } = renderHook(({ states, checkedResultIds }: { states: ReadonlyMap<string, string>; checkedResultIds: ReadonlySet<string> }) =>
    useFirstRow({ jobId: 'job-1', defined: true, targetIds, photoOf: id => photos.get(id), states, evidence, checkedResultIds }),
  { initialProps: { states: ready as ReadonlyMap<string, string>, checkedResultIds: none } });
  const planned = () => new Set(result.current.plan?.walk.map(entry => entry.ordinal));
  await waitFor(() => { expect(planned()).toEqual(new Set(order.slice(0, 20))); });
  rerender({ states: new Map([...ready, [`ref-${unseen.toString()}`, 'kept'], [`ref-${seen.toString()}`, 'kept']]), checkedResultIds: new Set([`method:job-1:${seen.toString()}`]) });
  await waitFor(() => { expect(planned()).toEqual(new Set(order.slice(0, 21).filter(ordinal => ordinal !== unseen))); });
});
