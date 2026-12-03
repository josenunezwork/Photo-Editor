import { describe, expect, it } from 'vitest';
import { GeneralImageModelTurnError } from './errors';
import { parseGeneralImageProposalDiagnostic, proposalDiagnosticFromDetail } from './proposalDiagnostic';

describe('closed proposal diagnostics', () => {
  it('retains contract paths but never provider values, unknown keys or unbounded indices', () => {
    expect(proposalDiagnosticFromDetail('layer-program-plan proposal does not parse (pre[2].node.params.exposure out of range -8..8)'))
      .toEqual({ path: 'proposal.pre[2].node.params.exposure', reason: 'invalid-value' });
    for (const path of ['proposal.secretKey', 'proposal.data:image/png;base64,PRIVATE', 'proposal.pre[999].id', 'proposal.' + 'pre.'.repeat(100)]) {
      expect(parseGeneralImageProposalDiagnostic({ path, reason: 'invalid-value' })).toBeNull();
    }
    expect(parseGeneralImageProposalDiagnostic({ path: 'proposal', reason: 'PRIVATE' })).toBeNull();
    expect(parseGeneralImageProposalDiagnostic({ path: 'proposal', reason: 'invalid-value', raw: 'PRIVATE' })).toBeNull();
    const diagnostic = new GeneralImageModelTurnError('invalid-proposal', null, 'data:image/png;base64,PRIVATE secretKey').diagnostic;
    expect(JSON.stringify(diagnostic)).not.toMatch(/PRIVATE|secretKey|base64/);
  });
});
