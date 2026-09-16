import { describe, expect, it } from 'vitest';

import { createBlankDocument, type Document } from '@/model/Document';
import { createHistoryState, type Command } from '@/state/history';
import { commandPublishedForDocument, useEditorStore } from '@/state/editorStore';
import {
  captureAgentMutationCheckpoint,
  capturePublishedAgentMutationCheckpointV1,
  consumeAgentMutationCheckpointSuccessorV1,
  revertAgentMutationCheckpoint,
  type AgentMutationCheckpoint,
} from './agentMutationCheckpoint';
import {
  advanceAgentAutopilotCommittedSuccessorV1,
  agentAutopilotTaskGrantBudgetV1,
  consumeAgentAutopilotCallProofV1,
  createAgentAutopilotTaskGrantV1,
  deriveAgentAutopilotCallProofV1,
  revokeAgentAutopilotTaskGrantV1,
  type AgentAutopilotCallProofInputV1,
  type AgentAutopilotDocumentFenceV1,
} from '@/lib/automation/agent/trust/agentAutopilotTaskGrant';

const ACTION_DIGEST = 'a'.repeat(64);
const OTHER_ACTION_DIGEST = 'b'.repeat(64);
const POLICY_SNAPSHOT = Object.freeze({ mode: 'autopilot-test' });
const SOURCE_CALL = {
  name: 'gimpshop.manage_effect',
  arguments: { action: 'add', layer: 'layer-1', op: 'gaussian-blur', target: 'layer' },
};
const RECIPE_CALL = {
  name: 'gimpshop.apply_recipe',
  arguments: { recipe: { steps: [{ action: 'denoise', type: 'apply-photo-action' }] } },
};
const REVERT_CALL = { name: 'gimpshop.revert_last_agent_change', arguments: {} };

interface Fixture {
  readonly source: Document;
  readonly before: Document;
  readonly beforeHistory: ReturnType<typeof createHistoryState>;
  readonly after: Document;
  readonly checkpoint: AgentMutationCheckpoint;
  readonly command: Command;
}

function immediateGate() {
  return { runExclusive: async <T>(work: () => T | Promise<T>) => work() };
}

function fence(document: Document, generation = 1): AgentAutopilotDocumentFenceV1 {
  return { id: document.id, generation, revision: document.revision };
}

function fixture(): Fixture {
  const source = createBlankDocument(20, 20, 'Autopilot source');
  const before = createBlankDocument(20, 20, 'Autopilot output');
  const beforeHistory = createHistoryState();
  useEditorStore.setState({ document: before, history: beforeHistory, dirty: false });

  const afterDraft = { ...before, name: 'Autopilot output edited' };
  const witness = useEditorStore.getState().commitCompletedDocumentResourceCommand(
    'Autopilot adjustment',
    before,
    afterDraft,
    () => undefined,
    () => undefined,
  );
  const state = useEditorStore.getState();
  const after = state.document;
  const command = state.history.undoStack[state.history.undoStack.length - 1];
  if (!witness || !after || !command) throw new Error('Expected a published resource command.');
  expect(commandPublishedForDocument(after)).toBe(command);

  const captured = capturePublishedAgentMutationCheckpointV1({
    beforeDocument: before,
    afterDocument: after,
    beforeHistory,
    state,
    expectedCommand: command,
    actionDigest: ACTION_DIGEST,
  });
  if (!captured.ok) throw new Error('Expected a publication-bound checkpoint: ' + captured.reason);
  return { source, before, beforeHistory, after, checkpoint: captured.checkpoint, command };
}

function nextFixture(source: Document): Fixture {
  const before = useEditorStore.getState().document;
  const beforeHistory = useEditorStore.getState().history;
  if (!before) throw new Error('Expected an active output document.');
  const afterDraft = { ...before, name: before.name + ' next' };
  const witness = useEditorStore.getState().commitCompletedDocumentResourceCommand(
    'Autopilot second adjustment',
    before,
    afterDraft,
    () => undefined,
    () => undefined,
  );
  const state = useEditorStore.getState();
  const after = state.document;
  const command = state.history.undoStack[state.history.undoStack.length - 1];
  if (!witness || !after || !command) throw new Error('Expected a second published resource command.');
  expect(commandPublishedForDocument(after)).toBe(command);
  const captured = capturePublishedAgentMutationCheckpointV1({
    beforeDocument: before,
    afterDocument: after,
    beforeHistory,
    state,
    expectedCommand: command,
    actionDigest: ACTION_DIGEST,
  });
  if (!captured.ok) throw new Error('Expected a second publication-bound checkpoint: ' + captured.reason);
  return { source, before, beforeHistory, after, checkpoint: captured.checkpoint, command };
}

function grantFor(fixtureValue: Fixture) {
  const grant = createAgentAutopilotTaskGrantV1({
    executionEpoch: 7,
    initialGoal: 'Make the output feel cinematic.',
    nowMs: 100,
    operationPolicySnapshot: POLICY_SNAPSHOT,
    outputDocument: fence(fixtureValue.before),
    outputDocumentObject: fixtureValue.before,
    proofRule: 'task',
    providerRecipient: 'test-provider',
    runId: 'autopilot-settlement-run',
    runSource: 'test-provider',
    sourceDocument: fence(fixtureValue.source),
    sourceDocumentObject: fixtureValue.source,
  });
  if (!grant) throw new Error('Expected an Autopilot grant.');
  return grant;
}

function proofInput(
  fixtureValue: Fixture,
  document: Document,
  call: unknown,
  actionDigest = ACTION_DIGEST,
  nowMs = 101,
  generation = 1,
): AgentAutopilotCallProofInputV1 {
  return {
    actionDigest,
    actionId: `action-${document.revision}-${typeof call === 'object' && call !== null && 'name' in call ? String(call.name) : 'unknown'}`,
    basedOnObservationDigest: 'observation-digest',
    executionEpoch: 7,
    initialGoal: 'Make the output feel cinematic.',
    nowMs,
    operationPolicySnapshot: POLICY_SNAPSHOT,
    outputDocument: fence(document, generation),
    outputDocumentObject: document,
    providerRecipient: 'test-provider',
    runId: 'autopilot-settlement-run',
    runSource: 'test-provider',
    sourceDocument: fence(fixtureValue.source),
    sourceDocumentObject: fixtureValue.source,
    toolCall: call,
  };
}

function consumeProof(grant: object, input: AgentAutopilotCallProofInputV1) {
  const proof = deriveAgentAutopilotCallProofV1(grant, input);
  if (!proof) throw new Error('Expected an exact Autopilot call proof.');
  expect(consumeAgentAutopilotCallProofV1(proof, input)).toBe(true);
  return proof;
}

async function revertFixture(value: Fixture): Promise<void> {
  await expect(revertAgentMutationCheckpoint(value.checkpoint, {
    executionGate: immediateGate(),
    getState: () => useEditorStore.getState(),
  })).resolves.toMatchObject({ outcome: 'reverted', revisionAfter: value.before.revision });
}

describe('Autopilot settlement checkpoint integration', () => {
  it('accepts two real published successors with fresh generations, admits apply_recipe, then reverts once', async () => {
    const previous = useEditorStore.getState();
    try {
      const first = fixture();
      const grant = grantFor(first);
      const firstProof = consumeProof(grant, proofInput(first, first.before, RECIPE_CALL, ACTION_DIGEST, 101, 1));
      expect(advanceAgentAutopilotCommittedSuccessorV1(grant, {
        executionEpoch: 7,
        nowMs: 102,
        predecessorObject: first.before,
        proof: firstProof,
        runId: 'autopilot-settlement-run',
        successorObject: first.after,
        checkpoint: first.checkpoint,
        successorGeneration: 2,
      })).toBe(true);
      expect(agentAutopilotTaskGrantBudgetV1(grant, 102)).toMatchObject({ active: true, remainingMutations: 7 });

      const second = nextFixture(first.source);
      const secondProof = consumeProof(grant, proofInput(second, second.before, SOURCE_CALL, ACTION_DIGEST, 103, 2));
      expect(advanceAgentAutopilotCommittedSuccessorV1(grant, {
        executionEpoch: 7,
        nowMs: 104,
        predecessorObject: second.before,
        proof: secondProof,
        runId: 'autopilot-settlement-run',
        successorObject: second.after,
        checkpoint: second.checkpoint,
        successorGeneration: 3,
      })).toBe(true);
      expect(agentAutopilotTaskGrantBudgetV1(grant, 104)).toMatchObject({ active: true, remainingMutations: 6 });

      const revertProof = consumeProof(grant, proofInput(second, second.after, REVERT_CALL, ACTION_DIGEST, 105, 3));
      await revertFixture(second);
      expect(advanceAgentAutopilotCommittedSuccessorV1(grant, {
        executionEpoch: 7,
        nowMs: 106,
        predecessorObject: second.after,
        proof: revertProof,
        runId: 'autopilot-settlement-run',
        successorObject: second.before,
        checkpoint: second.checkpoint,
        successorGeneration: 4,
      })).toBe(true);
      expect(agentAutopilotTaskGrantBudgetV1(grant, 106)).toMatchObject({ active: true, remainingMutations: 5 });
      expect(useEditorStore.getState().document).toBe(second.before);
    } finally {
      useEditorStore.setState({ document: previous.document, history: previous.history, dirty: previous.dirty });
    }
  });

  it('rejects generic and copied checkpoints at the real grant successor boundary', () => {
    const previous = useEditorStore.getState();
    try {
      const value = fixture();
      const generic = captureAgentMutationCheckpoint({
        beforeDocument: value.before,
        afterDocument: value.after,
        beforeHistory: value.beforeHistory,
        state: useEditorStore.getState(),
        expectedCommand: value.command,
        actionDigest: ACTION_DIGEST,
      });
      if (!generic.ok) throw new Error('Expected generic checkpoint: ' + generic.reason);
      const grant = grantFor(value);
      const proof = consumeProof(grant, proofInput(value, value.before, SOURCE_CALL));
      expect(advanceAgentAutopilotCommittedSuccessorV1(grant, {
        executionEpoch: 7,
        nowMs: 102,
        predecessorObject: value.before,
        proof,
        runId: 'autopilot-settlement-run',
        successorObject: value.after,
        checkpoint: generic.checkpoint,
        successorGeneration: 2,
      })).toBe(false);
      expect(agentAutopilotTaskGrantBudgetV1(grant, 102)?.active).toBe(false);

      const copiedGrant = grantFor(value);
      const copiedProof = consumeProof(copiedGrant, proofInput(value, value.before, SOURCE_CALL));
      expect(advanceAgentAutopilotCommittedSuccessorV1(copiedGrant, {
        executionEpoch: 7,
        nowMs: 102,
        predecessorObject: value.before,
        proof: copiedProof,
        runId: 'autopilot-settlement-run',
        successorObject: value.after,
        checkpoint: { ...value.checkpoint },
        successorGeneration: 2,
      })).toBe(false);
      expect(agentAutopilotTaskGrantBudgetV1(copiedGrant, 102)?.active).toBe(false);
    } finally {
      useEditorStore.setState({ document: previous.document, history: previous.history, dirty: previous.dirty });
    }
  });

  it('rejects wrong action digest and wrong predecessor without consuming native undo', () => {
    const previous = useEditorStore.getState();
    try {
      const value = fixture();
      const digestGrant = grantFor(value);
      const digestProof = consumeProof(digestGrant, proofInput(value, value.before, SOURCE_CALL, OTHER_ACTION_DIGEST));
      expect(advanceAgentAutopilotCommittedSuccessorV1(digestGrant, {
        executionEpoch: 7,
        nowMs: 102,
        predecessorObject: value.before,
        proof: digestProof,
        runId: 'autopilot-settlement-run',
        successorObject: value.after,
        checkpoint: value.checkpoint,
        successorGeneration: 2,
      })).toBe(false);
      expect(useEditorStore.getState().history.undoStack).toEqual([value.command]);

      useEditorStore.setState({ document: value.before, history: value.beforeHistory, dirty: false });
      const second = fixture();
      const predecessorGrant = grantFor(second);
      const predecessorProof = consumeProof(predecessorGrant, proofInput(second, second.before, SOURCE_CALL));
      const wrongPredecessor = { ...second.before };
      expect(advanceAgentAutopilotCommittedSuccessorV1(predecessorGrant, {
        executionEpoch: 7,
        nowMs: 102,
        predecessorObject: wrongPredecessor,
        proof: predecessorProof,
        runId: 'autopilot-settlement-run',
        successorObject: second.after,
        checkpoint: second.checkpoint,
        successorGeneration: 2,
      })).toBe(false);
      expect(useEditorStore.getState().document).toBe(second.after);
    } finally {
      useEditorStore.setState({ document: previous.document, history: previous.history, dirty: previous.dirty });
    }
  });

  it('fails closed for foreign document, human-command, and history substitutions', () => {
    const previous = useEditorStore.getState();
    try {
      const documentClone = fixture();
      useEditorStore.setState({ document: { ...documentClone.after } });
      expect(consumeAgentMutationCheckpointSuccessorV1(documentClone.checkpoint, {
        afterDocument: documentClone.after,
        beforeDocument: documentClone.before,
        direction: 'forward',
        expectedActionDigest: ACTION_DIGEST,
      })).toBe(false);

      const historyClone = fixture();
      const foreignCommand: Command = { label: 'Human edit', do: () => undefined, undo: () => undefined };
      useEditorStore.setState({ history: { ...useEditorStore.getState().history, undoStack: [foreignCommand] } });
      expect(consumeAgentMutationCheckpointSuccessorV1(historyClone.checkpoint, {
        afterDocument: historyClone.after,
        beforeDocument: historyClone.before,
        direction: 'forward',
        expectedActionDigest: ACTION_DIGEST,
      })).toBe(false);

      const humanCommand = fixture();
      useEditorStore.getState().commitCompletedResourceCommand('Human edit', () => undefined, () => undefined);
      expect(consumeAgentMutationCheckpointSuccessorV1(humanCommand.checkpoint, {
        afterDocument: humanCommand.after,
        beforeDocument: humanCommand.before,
        direction: 'forward',
        expectedActionDigest: ACTION_DIGEST,
      })).toBe(false);
    } finally {
      useEditorStore.setState({ document: previous.document, history: previous.history, dirty: previous.dirty });
    }
  });

  it('allows each checkpoint direction once and rejects forward/revert replay', async () => {
    const previous = useEditorStore.getState();
    try {
      const value = fixture();
      expect(consumeAgentMutationCheckpointSuccessorV1(value.checkpoint, {
        afterDocument: value.after,
        beforeDocument: value.before,
        direction: 'forward',
        expectedActionDigest: ACTION_DIGEST,
      })).toBe(true);
      expect(consumeAgentMutationCheckpointSuccessorV1(value.checkpoint, {
        afterDocument: value.after,
        beforeDocument: value.before,
        direction: 'forward',
        expectedActionDigest: ACTION_DIGEST,
      })).toBe(false);

      await revertFixture(value);
      expect(consumeAgentMutationCheckpointSuccessorV1(value.checkpoint, {
        afterDocument: value.before,
        beforeDocument: value.after,
        direction: 'revert',
      })).toBe(true);
      expect(consumeAgentMutationCheckpointSuccessorV1(value.checkpoint, {
        afterDocument: value.before,
        beforeDocument: value.after,
        direction: 'revert',
      })).toBe(false);
    } finally {
      useEditorStore.setState({ document: previous.document, history: previous.history, dirty: previous.dirty });
    }
  });

  it('rejects advancement after explicit revoke and after the grant deadline', () => {
    const previous = useEditorStore.getState();
    try {
      const revoked = fixture();
      const revokedGrant = grantFor(revoked);
      const revokedProof = consumeProof(revokedGrant, proofInput(revoked, revoked.before, SOURCE_CALL));
      revokeAgentAutopilotTaskGrantV1(revokedGrant);
      expect(advanceAgentAutopilotCommittedSuccessorV1(revokedGrant, {
        executionEpoch: 7,
        nowMs: 102,
        predecessorObject: revoked.before,
        proof: revokedProof,
        runId: 'autopilot-settlement-run',
        successorObject: revoked.after,
        checkpoint: revoked.checkpoint,
        successorGeneration: 2,
      })).toBe(false);

      const expired = fixture();
      const expiredGrant = grantFor(expired);
      const expiredProof = consumeProof(expiredGrant, proofInput(expired, expired.before, SOURCE_CALL));
      expect(advanceAgentAutopilotCommittedSuccessorV1(expiredGrant, {
        executionEpoch: 7,
        nowMs: 100 + 6 * 60 * 1000 + 1,
        predecessorObject: expired.before,
        proof: expiredProof,
        runId: 'autopilot-settlement-run',
        successorObject: expired.after,
        checkpoint: expired.checkpoint,
        successorGeneration: 2,
      })).toBe(false);
      expect(agentAutopilotTaskGrantBudgetV1(expiredGrant, 100 + 6 * 60 * 1000 + 1)?.active).toBe(false);
    } finally {
      useEditorStore.setState({ document: previous.document, history: previous.history, dirty: previous.dirty });
    }
  });
});
