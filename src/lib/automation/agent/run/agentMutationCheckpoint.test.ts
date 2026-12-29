import { describe, expect, it, vi } from 'vitest';

import { createBlankDocument, type Document } from '@/model/Document';
import { createHistoryState, pushCommand, type Command } from '@/state/history';
import {
  captureAgentMutationCheckpoint,
  verifyAgentMutationCheckpointTransition,
} from './agentMutationCheckpoint';

const DIGEST = 'a'.repeat(64);

function documents(): { before: Document; after: Document } {
  const before = createBlankDocument(20, 20, 'Before');
  return { before, after: { ...before, name: 'After', revision: before.revision + 1 } };
}

function command(label = 'Agent adjustment'): Command {
  return { label, do: vi.fn(), undo: vi.fn() };
}

describe('agent mutation checkpoint', () => {
  it('captures an opaque checkpoint for one confirmed transition and verifies it against the current stack', () => {
    const { before, after } = documents();
    const cmd = command('Sensitive layer name');
    const beforeHistory = createHistoryState();
    const afterHistory = pushCommand(beforeHistory, cmd);
    const captured = captureAgentMutationCheckpoint({
      beforeDocument: before,
      afterDocument: after,
      beforeHistory,
      state: { document: after, history: afterHistory },
      expectedCommand: cmd,
      actionDigest: DIGEST,
    });
    expect(captured.ok).toBe(true);
    if (!captured.ok) return;

    const { checkpoint } = captured;
    expect(verifyAgentMutationCheckpointTransition(checkpoint, before, after, afterHistory)).toBe(true);
    expect(verifyAgentMutationCheckpointTransition(checkpoint, before, { ...after }, afterHistory)).toBe(false);
    expect(verifyAgentMutationCheckpointTransition(checkpoint, before, after, pushCommand(afterHistory, command('Later')))).toBe(false);
    expect(verifyAgentMutationCheckpointTransition({ ...checkpoint }, before, after, afterHistory)).toBe(false);

    expect(Object.getPrototypeOf(checkpoint)).toBeNull();
    expect(Object.isFrozen(checkpoint)).toBe(true);
    expect(Object.keys(checkpoint)).toEqual([]);
    expect(JSON.stringify(checkpoint)).toBe('{}');
    expect({ ...checkpoint }).toEqual({});
    expect(JSON.stringify(structuredClone(checkpoint))).toBe('{}');
  });

  it('rejects ABA clones, missing/trimmed history, invalid digest, skipped revisions, and reentrant pushes', () => {
    const { before, after } = documents();
    const cmd = command();
    const afterHistory = pushCommand(createHistoryState(), cmd);
    const state = { document: after, history: afterHistory };

    expect(captureAgentMutationCheckpoint({ beforeDocument: before, afterDocument: after, beforeHistory: createHistoryState(), state: { ...state, document: { ...after } }, expectedCommand: cmd, actionDigest: DIGEST }))
      .toEqual({ ok: false, reason: 'document-identity-mismatch' });
    expect(captureAgentMutationCheckpoint({ beforeDocument: before, afterDocument: after, beforeHistory: createHistoryState(), state: { ...state, history: createHistoryState() }, expectedCommand: cmd, actionDigest: DIGEST }))
      .toEqual({ ok: false, reason: 'top-history-command-missing' });
    expect(captureAgentMutationCheckpoint({ beforeDocument: before, afterDocument: after, beforeHistory: createHistoryState(), state, expectedCommand: cmd, actionDigest: 'not a digest' }))
      .toEqual({ ok: false, reason: 'invalid-action-digest' });
    expect(captureAgentMutationCheckpoint({ beforeDocument: before, afterDocument: after, beforeHistory: createHistoryState(), state, expectedCommand: cmd, actionDigest: 'A'.repeat(64) }))
      .toEqual({ ok: false, reason: 'invalid-action-digest' });

    const skippedAfter = { ...after, revision: before.revision + 2 };
    expect(captureAgentMutationCheckpoint({
      beforeDocument: before,
      afterDocument: skippedAfter,
      beforeHistory: createHistoryState(),
      state: { ...state, document: skippedAfter },
      expectedCommand: cmd,
      actionDigest: DIGEST,
    })).toEqual({ ok: false, reason: 'revision-order-invalid' });

    const second = command('Reentrant command');
    expect(captureAgentMutationCheckpoint({
      beforeDocument: before,
      afterDocument: after,
      beforeHistory: createHistoryState(),
      state: { ...state, history: pushCommand(afterHistory, second) },
      expectedCommand: second,
      actionDigest: DIGEST,
    })).toEqual({ ok: false, reason: 'history-transition-invalid' });

    expect(captureAgentMutationCheckpoint({
      beforeDocument: before,
      afterDocument: after,
      beforeHistory: createHistoryState(),
      state,
      expectedCommand: command('Different object'),
      actionDigest: DIGEST,
    })).toEqual({ ok: false, reason: 'expected-command-mismatch' });
  });

  it('keeps the note when depth trim or a full History drops a heavy step from the middle', () => {
    const { before, after } = documents();
    const oldest = command('Oldest');
    const retained = command('Retained');
    const agent = command('Agent');
    const depthBefore = pushCommand(pushCommand(createHistoryState(2), oldest), retained);
    const depthAfter = pushCommand(depthBefore, agent);
    expect(depthAfter.undoStack).toEqual([retained, agent]);
    expect(captureAgentMutationCheckpoint({
      beforeDocument: before, afterDocument: after, beforeHistory: depthBefore,
      state: { document: after, history: depthAfter }, expectedCommand: agent, actionDigest: DIGEST,
    })).toMatchObject({ ok: true });

    const [cheap, heavy, middleAgent] = [command('Cheap'), { ...command('Heavy'), memoryBytes: 8000 }, { ...command('Agent'), memoryBytes: 4000 }];
    const full = pushCommand(pushCommand(createHistoryState(120, 10000), cheap), heavy);
    const history = pushCommand(full, middleAgent);
    expect(history.undoStack).toEqual([cheap, middleAgent]);
    const capture = (undoStack: Command[], beforeHistory = full) => captureAgentMutationCheckpoint({
      beforeDocument: before, afterDocument: after, beforeHistory,
      state: { document: after, history: { ...history, undoStack } }, expectedCommand: middleAgent, actionDigest: DIGEST,
    });
    expect(capture(history.undoStack)).toMatchObject({ ok: true });
    expect(capture([heavy, cheap, middleAgent])).toEqual({ ok: false, reason: 'history-transition-invalid' });
    expect(capture([command('Foreign'), middleAgent])).toEqual({ ok: false, reason: 'history-transition-invalid' });
  });
});
