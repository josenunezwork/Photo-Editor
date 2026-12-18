import { describe, expect, it } from 'vitest';

import { pickFirstMember } from './groupFirstPick';

const refIds = Array.from({ length: 12 }, (_, index) => `ref-${String(index).padStart(2, '0')}`);

describe('pickFirstMember', () => {
  it('is the same for the same run id', async () => {
    expect(await pickFirstMember('job-a', refIds)).toBe(await pickFirstMember('job-a', refIds));
  });

  it('does not depend on the order the photos are listed in', async () => {
    const pick = await pickFirstMember('job-a', refIds);
    expect(await pickFirstMember('job-a', [...refIds].reverse())).toBe(pick);
    expect(await pickFirstMember('job-a', [...refIds.slice(5), ...refIds.slice(0, 5)])).toBe(pick);
    expect(refIds).toContain(pick);
  });

  it('is not always the first in line', async () => {
    const picks = await Promise.all(Array.from({ length: 50 }, (_, index) => pickFirstMember(`job-${index}`, refIds)));
    expect(picks.every(pick => pick !== null && refIds.includes(pick))).toBe(true);
    expect(picks.some(pick => pick !== refIds[0])).toBe(true);
    expect(new Set(picks).size).toBeGreaterThan(3);
  });

  it('gives null for no photos', async () => {
    expect(await pickFirstMember('job-a', [])).toBeNull();
  });
});
