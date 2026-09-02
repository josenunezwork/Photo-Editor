import { describe, expect, it } from 'vitest';
import { dispatchAgentSelectRectProposalV2 } from './agentSelectionProposalV2';
import { parseAgentManageSelectionV1 } from './agentSelection';

describe('select rect proposal V2', () => {
  it('only dispatches a bounded proposal to Local Region Review and never mutates V1 selection', () => {
    const review = dispatchAgentSelectRectProposalV2({ version: 'agent-select-rect-v2', rect: { x: 2, y: 3, width: 4, height: 5 }, disposition: 'local-region-review-required' }, { width: 10, height: 10 });
    expect(review).toEqual({ kind: 'local-region-review', reasonCode: 'human-choice-required', rect: { x: 2, y: 3, width: 4, height: 5 }, selectionMutation: false });
    expect(parseAgentManageSelectionV1({ operation: 'select-rect', rect: { x: 2, y: 3, width: 4, height: 5 } })).toBeNull();
  });

  it('rejects malformed review proposals without producing selection authority', () => {
    expect(dispatchAgentSelectRectProposalV2({ version: 'agent-select-rect-v2' }, { width: 10, height: 10 })).toBeNull();
  });
});
