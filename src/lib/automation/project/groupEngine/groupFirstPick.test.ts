import { expect, it } from 'vitest';
import { pickFirstMember } from './groupFirstPick';

const refIds = ['ref-c', 'ref-a', 'ref-d', 'ref-b'];

it('sends the photo the person chose first, and the fixed pick when that photo has left the group', async () => {
  const fixed = await pickFirstMember('job-1', refIds);
  expect(refIds).toContain(fixed);
  for (const chosen of refIds) expect(await pickFirstMember('job-1', refIds, chosen)).toBe(chosen);
  expect(await pickFirstMember('job-1', refIds, 'ref-gone')).toBe(fixed);
  expect(await pickFirstMember('job-1', [], 'ref-a')).toBeNull();
});

it('keeps the fixed pick whatever order the photos are listed in', async () => {
  const fixed = await pickFirstMember('job-1', refIds);
  expect(await pickFirstMember('job-1', [...refIds].reverse())).toBe(fixed);
});
