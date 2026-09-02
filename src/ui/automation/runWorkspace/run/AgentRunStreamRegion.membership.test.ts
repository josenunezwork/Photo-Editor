import { describe, it } from 'vitest';

import { expectOwnedMounts } from '../../../../test/agentRunRegionMembership';

/*
 * AX2 — the Stream region's membership, declared beside the region it
 * describes. A lane adding a mount to Stream edits the region module and
 * this file, and no other region's lane. The shared scanner asserts each
 * marker's owner set over the whole `runWorkspace/` + parent universe, so
 * co-location narrows who edits the declaration, never what the guard sees.
 */
describe('agent stream region membership', () => {
  it('keeps live run feedback and actions in the stream module', () => {
    expectOwnedMounts('runWorkspace/run/AgentRunStreamRegion.tsx', [
      '<AgentRunBudgetHud',
      'id="agent-run-connection-status"',
      '<AgentRunStatusPanel',
      '<AgentRunFailureStory',
    ]);
  });

  it('keeps the AX12 wait estimate inside the status panel it annotates', () => {
    // The status panel is the stream family's presentation of the live turn;
    // the measured wait figure mounts there and nowhere else.
    expectOwnedMounts('runWorkspace/run/AgentRunStatusPanel.tsx', [
      '<AgentRunWaitEstimate',
    ]);
  });
});
