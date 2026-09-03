/**
 * AX5 — operator-facing copy for the brief queue, in a lane-owned module.
 *
 * Deliberately NOT in `src/ui/automation/agentRun/workspace/copy.ts`: that file is
 * boot-adjacent against ~0.3 kB of install-precache headroom, and a sibling
 * lane (AX8) ships a source-text scanner over it this round — added strings
 * there would redden its suite on land order alone. This module rides the
 * on-demand `agent-brief` chunk with the queue it describes, and is loaded by
 * the same gesture that queues.
 *
 * Every sentence must say that nothing started, and must not imply the run
 * will pick the brief up unattended. Status sentences are standalone and end
 * with a period (`AGENTS.md` §Copy conventions).
 */

export const AGENT_BRIEF_QUEUE_COPY = Object.freeze({
  /**
   * Run History's "Use as New Goal" while a run is live: the goal queued
   * instead of bouncing. Rendered through the region's checkpoint status
   * line; `agentBriefCopy.test.ts` pins that the region actually reads it.
   */
  'goal-queued-while-run-live':
    'This goal is waiting in the brief inbox. Nothing started; it will land in the goal field when this run is finished and the composer is empty.',
});
