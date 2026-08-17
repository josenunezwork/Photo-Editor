import { describe, expect, it } from 'vitest';
import { evaluateCreativeStudioEvidenceLadderV1, main } from './creative-studio-evidence-ladder';

describe('creative studio evidence ladder', () => {
  it('separates deterministic evidence from human visual-quality proof', async () => {
    const report = await evaluateCreativeStudioEvidenceLadderV1();
    expect(report.providerCalls).toBe(0);
    expect(report.candidateMutations).toBe(0);
    expect(report.humanReviewRequired).toContain('client-readiness');
    expect(report.claimExclusions).toContain('human-visual-quality');
  });

  it('has a closed offline CLI', async () => {
    const lines: string[] = [];
    expect(await main([], (line) => lines.push(line))).toBe(0);
    expect(JSON.parse(lines[0]!).status).toBe('completed');
    expect(await main(['--live'], () => undefined)).toBe(2);
  });
});
