import { describe, expect, it } from 'vitest';
import { matchRingSeamVeto, type TailVetoDraft } from './tailVeto';

const draft = (id: string, seam: number, physicalPenalty: number | null, hardChecks = true): TailVetoDraft => ({
  id: `remove-planted-mark:${id}`, route: id, hardChecks, physicalPenalty, signals: { seam },
});

describe('matchRingSeamVeto', () => {
  it('replaces a high-seam match-ring pick with the lowest-penalty low-seam hardChecks draft', () => {
    const chosen = draft('match-ring', 18.8, 0.71);
    const drafts = [chosen, draft('lama', 10.79, 1.0), draft('baseline', 4.9, 0.79), draft('donor', 3, 0.5, false)];
    expect(matchRingSeamVeto(chosen, drafts)?.route).toBe('baseline');
  });

  it('keeps the pick below the seam threshold, for other routes, and with no qualifying alternative', () => {
    expect(matchRingSeamVeto(draft('match-ring', 14.9, 0.7), [draft('match-ring', 14.9, 0.7), draft('lama', 1, 0.9)])).toBeNull();
    expect(matchRingSeamVeto(draft('lama', 30, 0.7), [draft('lama', 30, 0.7), draft('baseline', 1, 0.9)])).toBeNull();
    const chosen = draft('match-ring', 20, 0.7);
    expect(matchRingSeamVeto(chosen, [chosen, draft('lama', 10.01, 0.9), draft('donor', 2, 0.8, false)])).toBeNull();
  });

  it('falls back to list order when the physical penalty is not recorded', () => {
    const chosen = draft('match-ring', 20, null);
    expect(matchRingSeamVeto(chosen, [chosen, draft('donor', 5, null), draft('lama', 4, null)])?.route).toBe('donor');
  });
});
