import { expect, it } from 'vitest';
import type { ProjectPhotoResolvedLookState } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import { heldAllOfRun, resultGridOrder } from './resultGridOrder';

const states = new Map<string, ProjectPhotoResolvedLookState>([['b', 'needs-check'], ['c', 'ready'], ['d', 'held']]);
const photos = ['a', 'b', 'c', 'd'], runOrdinal = (id: string) => photos.indexOf(id);

it('draws every photo once: held ones first after the run, and in their own places while it goes', () => {
  const input = { photos, idOf: (id: string) => id, states, runOrdinal };
  expect(resultGridOrder(input).order).toEqual(['b', 'd', 'c', 'a']);
  const going = resultGridOrder({ ...input, heldWait: true });
  expect(going.order).toEqual(['c', 'a', 'b', 'd']);
  expect(going.pinned).toEqual(['b', 'd']);
});

it('sees a held photo of another run, whose decisions need not wait', () => {
  expect(heldAllOfRun(photos, states, runOrdinal)).toBe(true);
  expect(heldAllOfRun(photos, states, id => id === 'd' ? undefined : 0)).toBe(false);
});
