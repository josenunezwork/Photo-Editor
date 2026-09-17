import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { deriveAgentIntakeProofRuleV1 } from '@/ui/automation/agentRun/autopilot/agentIntakeProofRule';
import {
  agentAutopilotCallProofRefusalV1,
  createAgentAutopilotTaskGrantV1,
  reserveAgentAutopilotProviderRequestV1,
  reserveAgentAutopilotProviderTurnV1,
} from '@/lib/automation/agent/trust/agentAutopilotTaskGrant';

/*
 * ── OAS M4 (ADR 0088, root's decision 9, rung C) — THE PRE-RUN MARK ──────────
 *
 * M2 built the region pause for a run that had already started: a spatial goal
 * paused in place instead of ending `unsupported`. Rung C is the same pause
 * opened with NO run live — "Mark a region" beside the one prompt — and it is
 * the gesture, not a mode. What it leaves behind is exactly one fact, which
 * the derivation reads to declare `marked-region` when Make It is pressed.
 *
 * Two things have to be true of that fact and neither is about rendering:
 *
 *   · a SETTLED pre-run pause sets it and a CANCELLED one does not, so a rung
 *     is never declared on an intention (ADR 0088 invariant 1: the capability
 *     is minted by a human gesture on an exact preview, and a cancelled pause
 *     minted none);
 *   · a run that does declare it can reach no model turn at all, so the mark
 *     narrows the run rather than widening it.
 */

const ROOT = resolve(import.meta.dirname, '..', '..', '..', '..');
const workspace = readFileSync(
  join(ROOT, 'ui/automation/agentRun/AgentRunWorkspace.tsx'),
  'utf8',
)
  .replace(/\/\*[\s\S]*?\*\//gu, (block) => block.replace(/[^\n]/gu, ' '))
  .replace(/^[ \t]*\/\/.*$/gmu, (line) => line.replace(/./gu, ' '));

describe('the pre-run Mark declares rung C, and only on a settlement', () => {
  it('has one writer, in the pause settlement, behind the no-live-run test', () => {
    // One true-writing call site, and it is reached only when no Autopilot
    // task is live — i.e. exactly when the pause was the PRE-RUN Mark. A pause
    // inside a live run resumes that run instead, through the dispatch flag.
    expect(workspace.match(/setRegionMarked\(true\)/gu)?.length).toBe(1);
    const settled = workspace.slice(
      workspace.indexOf('onSettled: () => {'),
      workspace.indexOf('const [regionPauseProject, setRegionPauseProject]'),
    );
    expect(settled).not.toBe('');
    expect(settled).toContain('if (autopilotTaskRef.current === null) {');
    expect(settled).toContain('setRegionMarked(true);');
    // The cancel path writes nothing: a cancelled Mark leaves the intake
    // exactly where it found it, so the next press still derives `task`.
    const cancelled = workspace.slice(
      workspace.indexOf('onCancelled: () => {'),
      workspace.indexOf('onSettled: () => {'),
    );
    expect(cancelled).not.toBe('');
    expect(cancelled).not.toContain('setRegionMarked');
  });

  it('derives the rung from the mark, and nothing from a cancelled one', () => {
    expect(
      deriveAgentIntakeProofRuleV1({ pace: 'dont-stop', procedure: false, region: true }),
    ).toBe('marked-region');
    expect(
      deriveAgentIntakeProofRuleV1({ pace: 'dont-stop', procedure: false, region: false }),
    ).toBe('task');
  });

  it('reaches no model turn at all once it is declared', () => {
    /*
     * The narrowing, end to end on a real grant: the model's exact-call proof
     * is refused outright (M1), and neither reservation site will sell this
     * run a provider turn or a provider request (M4 item 8a). Nothing is
     * spent in the refusals — ADR 0088 invariant 2 — and the sibling suite
     * `agentAutopilotTaskGrant.test.ts` reads the counters across all three
     * non-task rungs to prove that; this case is the rung-C statement of it.
     */
    const route = Object.freeze({
      model: 'model',
      profile: 'autopilot',
      provider: 'provider',
      recipient: 'recipient',
      source: 'gemini',
    });
    const policySnapshot = Object.freeze({});
    const grant = createAgentAutopilotTaskGrantV1({
      executionEpoch: 1,
      initialGoal: 'Clean up the marked region.',
      nowMs: 100,
      operationPolicySnapshot: policySnapshot,
      outputDocument: { generation: 1, id: 'output', revision: 0 },
      outputDocumentObject: {},
      proofRule: 'marked-region',
      providerRecipient: 'configured-provider',
      resolvedRoute: route,
      runId: 'run-mark',
      runSource: 'gemini',
      sourceDocument: { generation: 1, id: 'source', revision: 4 },
      sourceDocumentObject: {},
    });
    expect(grant).not.toBeNull();
    expect(agentAutopilotCallProofRefusalV1(grant)).not.toBeNull();
    // Identical inputs on a `task` grant are admitted, so the two refusals
    // below are the RUNG's doing and not a malformed route or request.
    const task = createAgentAutopilotTaskGrantV1({
      executionEpoch: 1,
      initialGoal: 'Clean up the marked region.',
      nowMs: 100,
      operationPolicySnapshot: policySnapshot,
      outputDocument: { generation: 1, id: 'output', revision: 0 },
      outputDocumentObject: {},
      proofRule: 'task',
      providerRecipient: 'configured-provider',
      resolvedRoute: route,
      runId: 'run-mark',
      runSource: 'gemini',
      sourceDocument: { generation: 1, id: 'source', revision: 4 },
      sourceDocumentObject: {},
    });
    expect(
      reserveAgentAutopilotProviderRequestV1(task, {
        executionEpoch: 1,
        nowMs: 101,
        operationPolicySnapshot: policySnapshot,
        providerRecipient: 'configured-provider',
        request: 1,
        runId: 'run-mark',
        runSource: 'gemini',
        turn: 1,
      }),
    ).toBe(true);
    expect(
      reserveAgentAutopilotProviderTurnV1(grant, {
        executionEpoch: 1,
        nowMs: 101,
        route,
        runId: 'run-mark',
        turn: 1,
      }),
    ).toBeNull();
    expect(
      reserveAgentAutopilotProviderRequestV1(grant, {
        executionEpoch: 1,
        nowMs: 101,
        operationPolicySnapshot: policySnapshot,
        providerRecipient: 'configured-provider',
        request: 1,
        runId: 'run-mark',
        runSource: 'gemini',
        turn: 1,
      }),
    ).toBe(false);
  });
});
