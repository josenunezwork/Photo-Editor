import { describe, it } from 'vitest';

import { expectOwnedMounts } from '@/test/agentRunRegionMembership';

/*
 * AX2 — the Decision region's membership, declared beside the region it
 * describes. A lane adding a mount to Decision edits the region module and
 * this file, and no other region's lane. The shared scanner asserts each
 * marker's owner set over the extracted Agent Run + parent universe, so
 * co-location narrows who edits the declaration, never what the guard sees.
 */
describe('agent decision region membership', () => {
  it('keeps reviewed decisions and recovery in the decision module', () => {
    expectOwnedMounts('agentRun/run/AgentRunDecisionRegion.tsx', [
      '{pendingPlanReview ? (',
      '{pendingProposalReview ? (',
      '<AgentConversationThread',
      '<DeferredMilestoneReview',
      '<AgentRepairOfferCard',
      // AX25 / ADR 0062 — the pre-authorization opt-in mounts beside the
      // displayed prediction it is conditioned on, in this region only.
      '<AgentRepairPreauthorizationOptIn',
      '<RunRollbackControl',
      '<RunCheckpointList',
      '<SaveRunAsProcedure',
      // AX11 — the advisory confidence chip mounts in Decision and nowhere
      // else. The post-run Refine card is deliberately unmounted (owner
      // decision: zero bytes until the workspace lane wires it); when its
      // mount lands here, add its marker beside this one.
      '<ProposalConfidenceChip',
      // CR1 / CR2b — the program's single on-canvas chip-and-listbox host.
      // It mounts beside the proposal review and beside the plan card, both
      // in this region, through one local wrapper. A second chip anywhere —
      // the thing CR1 §5.2's composition contract exists to prevent — fails
      // here first.
      '<AgentCanvasReplyControls',
      // CR3 / CR3c — the strength handle mounts in Decision and nowhere else,
      // on both of its seats: beside an eligible keyless proposal review, and
      // beside the plan card whose one preset-born step it scrubs. A rail
      // mounted anywhere else would be a second value control over the same
      // canvas, which is the thing the one-host contract exists to prevent.
      '<AgentProposalStrengthRail',
      // CR4-mount — the one host's second seat, for a live run-history group
      // (north-star §11.21). It is the SAME host through a second local
      // wrapper in this same region, which is why `<AgentCanvasReplyControls`
      // above still has exactly one owning module: a run-history chip mounted
      // anywhere else would be the second chip the composition contract
      // exists to prevent.
      '<AgentInstantCanvasReplyHost',
    ]);
  });
});
