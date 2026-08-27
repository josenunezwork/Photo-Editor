import { beforeEach, describe, expect, it, vi } from 'vitest';

import { setAgentWorkspaceComposerOccupied } from '@/lib/agentWorkspaceGoalDraft';
import { createAgentAssignmentRecordV1, setAgentAssignmentLifecycleV1 } from '@/lib/automation/agent/agentAssignmentRecord';
import {
  AGENT_ASSIGNMENT_STORAGE_KEY,
  AGENT_ASSIGNMENT_STORE_VERSION,
  createAgentAssignmentV1,
  listAgentAssignmentsV1,
  updateAgentAssignmentV1,
} from '@/lib/automation/agent/agentAssignmentStore';

import {
  clearAgentAssignmentSegmentBridgeForTests,
  consumeBoundAgentAssignmentSegment,
  recordAgentAssignmentSegmentOutcome,
  startAgentAssignmentSegment,
} from './agentAssignmentSegmentBridge';

const NOW = 1_756_300_000_000;

function memoryStorage(entries: Record<string, string> = {}): Storage {
  const values = new Map(Object.entries(entries));
  return {
    get length() { return values.size; },
    clear: () => values.clear(),
    getItem: (key: string) => values.get(key) ?? null,
    key: (index: number) => [...values.keys()][index] ?? null,
    removeItem: (key: string) => { values.delete(key); },
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
}

async function seededStorage(): Promise<{ storage: Storage; assignmentId: string }> {
  const storage = memoryStorage();
  const created = await createAgentAssignmentV1({
    title: 'Catalog spring shoot',
    brief: 'Neutralize the white balance on every hero image.',
    constraints: [],
    successChecks: [],
    scope: { kind: 'active-document' },
  }, { now: NOW, storage });
  if (created.status !== 'stored') throw new Error(`seed failed: ${created.status}`);
  return { storage, assignmentId: created.record.id };
}

beforeEach(() => {
  clearAgentAssignmentSegmentBridgeForTests();
  setAgentWorkspaceComposerOccupied(false);
});

describe('startAgentAssignmentSegment', () => {
  it('drafts the brief, focuses the workspace, and appends one pending segment', async () => {
    const { storage, assignmentId } = await seededStorage();
    const published: string[] = [];
    const opened = vi.fn();
    const result = await startAgentAssignmentSegment(assignmentId, {
      storage,
      now: () => NOW + 1_000,
      publishDraft: (text) => published.push(text),
      openWorkspace: opened,
      isComposerOccupied: () => false,
    });
    expect(result.code).toBe('segment-started');
    if (result.code !== 'segment-started') return;
    expect(published).toEqual(['Neutralize the white balance on every hero image.']);
    expect(opened).toHaveBeenCalledTimes(1);
    const listed = await listAgentAssignmentsV1(storage);
    if (listed.status !== 'ready') throw new Error('list failed');
    const record = listed.assignments[0]!;
    expect(record.lifecycle).toBe('active');
    expect(record.segments).toHaveLength(1);
    expect(record.segments[0]!.segmentId).toBe(result.segmentId);
    expect(record.segments[0]!.endedAt).toBeNull();
  });

  // Mutation M7 target: the binding is single-use by contract, so one
  // segment's binding can never leak into a later run.
  it('binds the segment for exactly one consume', async () => {
    const { storage, assignmentId } = await seededStorage();
    const result = await startAgentAssignmentSegment(assignmentId, {
      storage,
      now: () => NOW + 1_000,
      publishDraft: () => undefined,
      openWorkspace: () => undefined,
      isComposerOccupied: () => false,
    });
    if (result.code !== 'segment-started') throw new Error('start failed');
    expect(consumeBoundAgentAssignmentSegment()).toEqual({ assignmentId, segmentId: result.segmentId });
    expect(consumeBoundAgentAssignmentSegment()).toBeNull();
  });

  it('refuses a closed assignment, an unknown id, and a broken store, each with a code', async () => {
    const { storage, assignmentId } = await seededStorage();
    const listed = await listAgentAssignmentsV1(storage);
    if (listed.status !== 'ready') throw new Error('list failed');
    const record = listed.assignments[0]!;
    const closed = await setAgentAssignmentLifecycleV1(record, { lifecycle: 'closed', now: NOW + 1 });
    if (!closed.ok) throw new Error('close failed');
    const updated = await updateAgentAssignmentV1(
      { id: record.id, expectedRecordDigest: record.recordDigest, next: closed.record },
      storage,
    );
    if (updated.status !== 'updated') throw new Error('update failed');
    await expect(startAgentAssignmentSegment(assignmentId, { storage })).resolves.toEqual({
      code: 'assignment-closed',
    });
    await expect(startAgentAssignmentSegment('assignment-00000000-0000-4000-8000-00000000dead', { storage }))
      .resolves.toEqual({ code: 'assignment-not-found' });
    await expect(startAgentAssignmentSegment(assignmentId, { storage: null })).resolves.toEqual({
      code: 'assignment-store-unavailable',
    });
    const malformed = memoryStorage({ [AGENT_ASSIGNMENT_STORAGE_KEY]: 'not json{' });
    await expect(startAgentAssignmentSegment(assignmentId, { storage: malformed })).resolves.toEqual({
      code: 'assignment-store-unreadable',
    });
    expect(consumeBoundAgentAssignmentSegment()).toBeNull();
  });

  it('never overwrites an occupied composer, and appends no segment when refused', async () => {
    const { storage, assignmentId } = await seededStorage();
    const before = await listAgentAssignmentsV1(storage);
    setAgentWorkspaceComposerOccupied(true);
    const published = vi.fn();
    // The default occupancy read (no injected isComposerOccupied) sees the
    // real mailbox flag.
    await expect(startAgentAssignmentSegment(assignmentId, {
      storage,
      publishDraft: published,
      openWorkspace: () => undefined,
    })).resolves.toEqual({ code: 'composer-occupied' });
    expect(published).not.toHaveBeenCalled();
    await expect(listAgentAssignmentsV1(storage)).resolves.toEqual(before);
    expect(consumeBoundAgentAssignmentSegment()).toBeNull();
  });

  it('unbinds and reports when the draft cannot be published', async () => {
    const { storage, assignmentId } = await seededStorage();
    await expect(startAgentAssignmentSegment(assignmentId, {
      storage,
      now: () => NOW + 1_000,
      publishDraft: () => { throw new Error('mailbox gone'); },
      openWorkspace: () => undefined,
      isComposerOccupied: () => false,
    })).resolves.toEqual({ code: 'draft-publish-failed' });
    expect(consumeBoundAgentAssignmentSegment()).toBeNull();
  });

  it('still reports started when only focusing the workspace fails', async () => {
    const { storage, assignmentId } = await seededStorage();
    const result = await startAgentAssignmentSegment(assignmentId, {
      storage,
      now: () => NOW + 1_000,
      publishDraft: () => undefined,
      openWorkspace: () => { throw new Error('layout gone'); },
      isComposerOccupied: () => false,
    });
    expect(result.code).toBe('segment-started');
  });
});

describe('recordAgentAssignmentSegmentOutcome', () => {
  it('closes the pending segment with the witnessed outcome, best-effort', async () => {
    const { storage, assignmentId } = await seededStorage();
    const started = await startAgentAssignmentSegment(assignmentId, {
      storage,
      now: () => NOW + 1_000,
      publishDraft: () => undefined,
      openWorkspace: () => undefined,
      isComposerOccupied: () => false,
    });
    if (started.code !== 'segment-started') throw new Error('start failed');
    recordAgentAssignmentSegmentOutcome({
      assignmentId,
      segmentId: started.segmentId,
      runKey: 'run-1a2b3c',
      terminalStatus: 'finished',
      endedAt: NOW + 9_000,
    }, { storage });
    await vi.waitFor(async () => {
      const listed = await listAgentAssignmentsV1(storage);
      if (listed.status !== 'ready') throw new Error('list failed');
      const segment = listed.assignments[0]!.segments[0]!;
      expect(segment.endedAt).toBe(NOW + 9_000);
      expect(segment.runKey).toBe('run-1a2b3c');
      expect(segment.terminalStatus).toBe('finished');
    });
  });

  it('never throws and changes nothing for an unknown segment or a dead store', async () => {
    const { storage, assignmentId } = await seededStorage();
    const before = await listAgentAssignmentsV1(storage);
    expect(() => recordAgentAssignmentSegmentOutcome({
      assignmentId,
      segmentId: 'segment-00000000-0000-4000-8000-00000000dead',
      runKey: 'run-1a2b3c',
      terminalStatus: 'finished',
      endedAt: NOW + 9_000,
    }, { storage })).not.toThrow();
    expect(() => recordAgentAssignmentSegmentOutcome({
      assignmentId,
      segmentId: 'segment-00000000-0000-4000-8000-00000000dead',
      runKey: 'run-1a2b3c',
      terminalStatus: 'finished',
      endedAt: NOW + 9_000,
    }, { storage: null })).not.toThrow();
    await new Promise((resolve) => { setTimeout(resolve, 10); });
    await expect(listAgentAssignmentsV1(storage)).resolves.toEqual(before);
  });
});

describe('storage envelope sanity', () => {
  it('the bridge writes through the same versioned envelope the store reads', async () => {
    const { storage, assignmentId } = await seededStorage();
    await startAgentAssignmentSegment(assignmentId, {
      storage,
      now: () => NOW + 1_000,
      publishDraft: () => undefined,
      openWorkspace: () => undefined,
      isComposerOccupied: () => false,
    });
    const raw = JSON.parse(storage.getItem(AGENT_ASSIGNMENT_STORAGE_KEY)!) as { version: string };
    expect(raw.version).toBe(AGENT_ASSIGNMENT_STORE_VERSION);
  });
});
