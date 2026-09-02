import { afterEach, describe, expect, it } from 'vitest';

import {
  consumeAgentWorkspaceGoalDraft,
  useAgentWorkspaceGoalDraftStore,
} from '@/lib/automation/agent/agentWorkspaceGoalDraft';
import { useAgentWorkspaceStore } from '@/lib/automation/agent/agentWorkspaceLayout';
import {
  enqueueAgentBriefV1,
  readAgentBriefInboxV1,
  type AgentBriefInboxOptionsV1,
} from './agentBriefInbox';
import {
  armAgentBriefPumpV1,
  promoteNextAgentBriefV1,
  queueAgentBriefV1,
} from './agentBriefPump';

interface MemoryStorage extends Storage {
  readonly writes: () => number;
}

function memoryStorage(entries: Record<string, string> = {}): MemoryStorage {
  const values = new Map(Object.entries(entries));
  let writes = 0;
  return {
    get length() { return values.size; },
    clear: () => values.clear(),
    getItem: (key: string) => values.get(key) ?? null,
    key: (index: number) => [...values.keys()][index] ?? null,
    removeItem: (key: string) => { values.delete(key); },
    setItem: (key: string, value: string) => { writes += 1; values.set(key, value); },
    writes: () => writes,
  };
}

let counter = 0;
function options(storage: Storage): AgentBriefInboxOptionsV1 {
  return { storage, now: () => 1_756_300_000_000, id: () => `brief-${(counter += 1)}` };
}

const originalPublish = useAgentWorkspaceGoalDraftStore.getState().publish;

afterEach(() => {
  armAgentBriefPumpV1()();
  useAgentWorkspaceGoalDraftStore.setState({
    pending: null,
    composerOccupied: false,
    publish: originalPublish,
  });
  useAgentWorkspaceStore.setState({ liveRunGuard: false });
});

/** Direct enqueue, so the gate cases exercise `promote` without an armed pump. */
function enqueued(storage: Storage, goalText: string): void {
  const result = enqueueAgentBriefV1({ origin: 'run-history', goalText }, options(storage));
  if (!result.ok) throw new Error(`enqueue failed: ${result.code}`);
}

/** Through the pump wrapper, which arms on success. */
function queued(storage: Storage, goalText: string): void {
  const result = queueAgentBriefV1({ origin: 'run-history', goalText }, options(storage));
  if (!result.ok) throw new Error(`enqueue failed: ${result.code}`);
}

describe('promoteNextAgentBriefV1 gates', () => {
  // Criterion 7: one case per gate, asserting no promotion and an unchanged inbox.
  it('does not promote while the mailbox holds a pending draft', () => {
    const storage = memoryStorage();
    enqueued(storage, 'Waiting goal');
    useAgentWorkspaceGoalDraftStore.setState({ pending: { goalText: 'Existing', seq: 1 } });
    expect(promoteNextAgentBriefV1(storage)).toBeNull();
    expect(readAgentBriefInboxV1(storage)).toHaveLength(1);
  });

  it('does not promote while the composer is occupied', () => {
    const storage = memoryStorage();
    enqueued(storage, 'Waiting goal');
    useAgentWorkspaceGoalDraftStore.setState({ composerOccupied: true });
    expect(promoteNextAgentBriefV1(storage)).toBeNull();
    expect(readAgentBriefInboxV1(storage)).toHaveLength(1);
  });

  it('does not promote while the live-run guard is up', () => {
    const storage = memoryStorage();
    enqueued(storage, 'Waiting goal');
    useAgentWorkspaceStore.setState({ liveRunGuard: true });
    expect(promoteNextAgentBriefV1(storage)).toBeNull();
    expect(readAgentBriefInboxV1(storage)).toHaveLength(1);
  });

  it('with all gates clear, publishes the exact text and shortens the inbox by one', () => {
    const storage = memoryStorage();
    enqueued(storage, 'First goal');
    enqueued(storage, 'Second goal');
    const headId = readAgentBriefInboxV1(storage)[0]!.id;
    const promoted = promoteNextAgentBriefV1(storage);
    expect(promoted).toBe(headId);
    expect(readAgentBriefInboxV1(storage)).toHaveLength(1);
    expect(consumeAgentWorkspaceGoalDraft()).toBe('First goal');
  });

  it('promotion is a draft handoff and nothing more: no workspace state moves', () => {
    const storage = memoryStorage();
    enqueued(storage, 'Quiet goal');
    const before = useAgentWorkspaceStore.getState();
    promoteNextAgentBriefV1(storage);
    const after = useAgentWorkspaceStore.getState();
    // The mailbox holds an UNCONSUMED pending draft — nothing consumed it,
    // nothing started, no workspace focus or open state moved.
    expect(after.open).toBe(before.open);
    expect(after.focusRequest).toBe(before.focusRequest);
    expect(after.liveRunGuard).toBe(false);
    expect(useAgentWorkspaceGoalDraftStore.getState().pending?.goalText).toBe('Quiet goal');
  });

  it('keeps the brief queued when the publish fails: recoverable, never lost', () => {
    const storage = memoryStorage();
    enqueued(storage, 'Fragile goal');
    useAgentWorkspaceGoalDraftStore.setState({
      publish: () => { throw new Error('mailbox unavailable'); },
    });
    expect(promoteNextAgentBriefV1(storage)).toBeNull();
    expect(readAgentBriefInboxV1(storage)).toHaveLength(1);
    expect(readAgentBriefInboxV1(storage)[0]!.goalText).toBe('Fragile goal');
  });
});

describe('armAgentBriefPumpV1 and queueAgentBriefV1', () => {
  it('queueing while the run is live starts nothing; the pump drains when the guard drops', () => {
    const storage = memoryStorage();
    useAgentWorkspaceStore.setState({ liveRunGuard: true });
    queued(storage, 'Queued during a live run');
    // Queued, not promoted: the mailbox is untouched while the guard is up.
    expect(useAgentWorkspaceGoalDraftStore.getState().pending).toBeNull();
    expect(readAgentBriefInboxV1(storage)).toHaveLength(1);
    // The run ends. The armed pump promotes on the store change — a draft
    // lands in the mailbox; nothing consumed it and nothing started.
    useAgentWorkspaceStore.setState({ liveRunGuard: false });
    expect(useAgentWorkspaceGoalDraftStore.getState().pending?.goalText).toBe(
      'Queued during a live run',
    );
    expect(readAgentBriefInboxV1(storage)).toHaveLength(0);
    expect(useAgentWorkspaceStore.getState().open).toBe(false);
  });

  it('refills one draft at a time as the workspace consumes', () => {
    const storage = memoryStorage();
    useAgentWorkspaceStore.setState({ liveRunGuard: true });
    queued(storage, 'First');
    queued(storage, 'Second');
    useAgentWorkspaceStore.setState({ liveRunGuard: false });
    // Only the head moved; the second brief waits for the consume.
    expect(useAgentWorkspaceGoalDraftStore.getState().pending?.goalText).toBe('First');
    expect(readAgentBriefInboxV1(storage)).toHaveLength(1);
    expect(consumeAgentWorkspaceGoalDraft()).toBe('First');
    // The consume cleared the slot, which the armed pump refills.
    expect(useAgentWorkspaceGoalDraftStore.getState().pending?.goalText).toBe('Second');
    expect(readAgentBriefInboxV1(storage)).toHaveLength(0);
  });

  it('arm is idempotent and its disposer stops promotion', () => {
    const storage = memoryStorage();
    const dispose = armAgentBriefPumpV1(storage);
    expect(armAgentBriefPumpV1(storage)).toBe(dispose);
    dispose();
    useAgentWorkspaceStore.setState({ liveRunGuard: true });
    queued(storage, 'Waiting');
    armAgentBriefPumpV1(storage)();
    useAgentWorkspaceStore.setState({ liveRunGuard: false });
    // Disarmed: the guard drop promotes nothing.
    expect(useAgentWorkspaceGoalDraftStore.getState().pending).toBeNull();
    expect(readAgentBriefInboxV1(storage)).toHaveLength(1);
  });

  it('queueAgentBriefV1 reports the refusal and does not arm on failure', () => {
    const storage = memoryStorage();
    const result = queueAgentBriefV1({ origin: 'run-history', goalText: '  ' }, options(storage));
    expect(result).toEqual({ ok: false, code: 'brief-invalid' });
    useAgentWorkspaceStore.setState({ liveRunGuard: true });
    useAgentWorkspaceStore.setState({ liveRunGuard: false });
    expect(useAgentWorkspaceGoalDraftStore.getState().pending).toBeNull();
  });
});
