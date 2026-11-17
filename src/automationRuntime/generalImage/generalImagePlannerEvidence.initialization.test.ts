import { expect, it, vi } from 'vitest';

const protocol = vi.hoisted(() => ({ ready: false, reads: 0 }));
vi.mock('@/lib/automation/generalImage/types', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/generalImage/types')>();
  return {
    ...actual,
    get GENERAL_IMAGE_LIMITS() {
      protocol.reads += 1;
      if (!protocol.ready) throw new ReferenceError('Protocol limits are not initialized');
      return actual.GENERAL_IMAGE_LIMITS;
    },
  };
});

it('initializes planner evidence before the protocol limits and reads caps only when used', async () => {
  const { GeneralImagePlannerEvidence } = await import('./generalImagePlannerEvidence');
  expect(protocol.reads).toBe(0);
  protocol.ready = true;
  const source = { id: 'source', name: 'Photo', role: 'source' as const, width: 1, height: 1, rgbaBase64: '' };
  const evidence = new GeneralImagePlannerEvidence();
  expect(evidence.read({ taskId: 'task', intentEpoch: 0, source, mask: null, assets: [], regions: [] })).toEqual([]);
  expect(protocol.reads).toBeGreaterThan(0);
});
