import { afterEach, describe, expect, it, vi } from 'vitest';

import { eraseLocalWorkspaceData } from '@/lib/hosted/localPrivacy';
import { clearRecentAssets } from '@/lib/library/libraryDb';
import { clearProviderKeys } from '@/lib/library/providerKeyStore';

import {
  appendPendingAgentAssignmentSegmentV1,
  parseAgentAssignmentRecordV1,
  setAgentAssignmentLifecycleV1,
  type AgentAssignmentRecordV1,
  type CreateAgentAssignmentInputV1,
} from './agentAssignmentRecord';
import {
  AGENT_ASSIGNMENT_STORAGE_KEY,
  AGENT_ASSIGNMENT_STORE_VERSION,
  MAX_AGENT_ASSIGNMENTS,
  clearAllAgentAssignmentsV1,
  createAgentAssignmentV1,
  deleteAgentAssignmentV1,
  listAgentAssignmentsV1,
  updateAgentAssignmentV1,
} from './agentAssignmentStore';

// The recents side table and the BYO-key table live inside `gimpshop-library`,
// which Erase Local Data must keep; mocking the two exported clears lets the
// erase-path test below run without standing up the Library database.
vi.mock('@/lib/library/providerKeyStore', () => ({
  clearProviderKeys: vi.fn(async () => true),
}));
const creativeCleanup = vi.hoisted(() => ({ delete: vi.fn(async () => undefined), clear: vi.fn(async () => undefined) }));
vi.mock('@/lib/library/libraryDb', () => ({
  clearRecentAssets: vi.fn(async () => true),
  openCreativeExampleDatabaseV1: vi.fn(),
  clearProjectSyncConsentsV1: vi.fn(async () => ({ complete: true, changedProjects: [] })),
  clearCreativeExampleDataV1: vi.fn(async () => true),
  deleteCreativeAssignmentDataV1: creativeCleanup.delete,
  clearCreativeAssignmentDataV1: creativeCleanup.clear,
}));

const NOW = 1_756_300_000_000;

interface CountingStorage extends Storage {
  readonly writes: () => number;
}

function memoryStorage(entries: Record<string, string> = {}): CountingStorage {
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

function quotaExhaustedStorage(): Storage {
  const base = memoryStorage();
  return {
    ...base,
    setItem: () => { throw new DOMException('quota', 'QuotaExceededError'); },
  };
}

const INPUT: CreateAgentAssignmentInputV1 = {
  title: 'Catalog spring shoot',
  brief: 'Neutralize the white balance on every hero image.',
  constraints: ['Never crop'],
  successChecks: ['Whites read neutral'],
  scope: { kind: 'active-document' },
};

async function storedRecord(storage: Storage, suffix = '0'): Promise<AgentAssignmentRecordV1> {
  const created = await createAgentAssignmentV1(INPUT, {
    now: NOW,
    id: `assignment-00000000-0000-4000-8000-00000000000${suffix}`.slice(0, 47),
    storage,
  });
  if (created.status !== 'stored') throw new Error(`fixture create failed: ${created.status}`);
  return created.record;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('agentAssignmentStore key discipline', () => {
  // Mutation M4' (string half): the erase path is `clearGimpshopStorage`'s
  // prefix match, so the key literal carrying the prefix is load-bearing.
  it("stores under a 'gimpshop:'-prefixed key", () => {
    expect(AGENT_ASSIGNMENT_STORAGE_KEY.startsWith('gimpshop:')).toBe(true);
  });

  it('pins the literal assignment cap', () => {
    expect(MAX_AGENT_ASSIGNMENTS).toBe(50);
  });

  // Mutation M4' (behavioral half): Erase Local Data actually removes the key,
  // via the prefix mechanism and nothing lane-specific.
  it('is erased by eraseLocalWorkspaceData', async () => {
    const local = memoryStorage({
      [AGENT_ASSIGNMENT_STORAGE_KEY]: '{"version":"agent-assignments-store-v1","assignments":[]}',
      unrelated: 'keep-me',
    });
    vi.stubGlobal('window', { localStorage: local, sessionStorage: memoryStorage() });

    await expect(eraseLocalWorkspaceData()).resolves.toEqual({ complete: true });
    expect(local.getItem(AGENT_ASSIGNMENT_STORAGE_KEY)).toBeNull();
    expect(local.getItem('unrelated')).toBe('keep-me');
    expect(vi.mocked(clearRecentAssets)).toHaveBeenCalled();
    expect(vi.mocked(clearProviderKeys)).toHaveBeenCalled();
  });
});

describe('listAgentAssignmentsV1', () => {
  it('treats an absent key as the empty baseline', async () => {
    await expect(listAgentAssignmentsV1(memoryStorage())).resolves.toEqual({ status: 'ready', assignments: [] });
  });

  it('reports unavailable storage without throwing', async () => {
    await expect(listAgentAssignmentsV1(null)).resolves.toEqual({
      status: 'unavailable',
      reason: 'storage-unavailable',
    });
    const throwing = { ...memoryStorage(), getItem: () => { throw new Error('blocked'); } };
    await expect(listAgentAssignmentsV1(throwing)).resolves.toEqual({
      status: 'unavailable',
      reason: 'storage-read-failed',
    });
  });

  it('never writes on read, and leaves a malformed value on disk', async () => {
    const storage = memoryStorage({ [AGENT_ASSIGNMENT_STORAGE_KEY]: 'not json{' });
    await expect(listAgentAssignmentsV1(storage)).resolves.toEqual({
      status: 'unreadable',
      reason: 'envelope-malformed',
    });
    expect(storage.getItem(AGENT_ASSIGNMENT_STORAGE_KEY)).toBe('not json{');
    expect(storage.writes()).toBe(0);
  });

  it('reads a tampered record as unreadable rather than repairing it', async () => {
    const storage = memoryStorage();
    const record = await storedRecord(storage);
    const raw = storage.getItem(AGENT_ASSIGNMENT_STORAGE_KEY)!;
    const tampered = raw.replace(record.brief, 'tampered brief text goes here now');
    storage.setItem(AGENT_ASSIGNMENT_STORAGE_KEY, tampered);
    const writesBefore = storage.writes();
    await expect(listAgentAssignmentsV1(storage)).resolves.toEqual({
      status: 'unreadable',
      reason: 'record-invalid',
    });
    expect(storage.getItem(AGENT_ASSIGNMENT_STORAGE_KEY)).toBe(tampered);
    expect(storage.writes()).toBe(writesBefore);
  });
});

describe('createAgentAssignmentV1', () => {
  it('stores a draft and lists it back', async () => {
    const storage = memoryStorage();
    const record = await storedRecord(storage);
    const listed = await listAgentAssignmentsV1(storage);
    expect(listed).toEqual({ status: 'ready', assignments: [record] });
    const raw = JSON.parse(storage.getItem(AGENT_ASSIGNMENT_STORAGE_KEY)!) as { version: string };
    expect(raw.version).toBe(AGENT_ASSIGNMENT_STORE_VERSION);
  });

  it('refuses a duplicate id and invalid input with coded results', async () => {
    const storage = memoryStorage();
    const record = await storedRecord(storage);
    await expect(createAgentAssignmentV1(INPUT, { now: NOW, id: record.id, storage })).resolves.toEqual({
      status: 'duplicate',
    });
    await expect(createAgentAssignmentV1({ ...INPUT, title: '' }, { now: NOW, storage })).resolves.toEqual({
      status: 'invalid',
    });
  });

  it('surfaces a quota-refused write as a visible failure, never silently', async () => {
    await expect(createAgentAssignmentV1(INPUT, { now: NOW, storage: quotaExhaustedStorage() })).resolves.toEqual({
      status: 'write-failed',
    });
  });

  it('never evicts live work: a cap of non-closed records is at-capacity', async () => {
    const storage = memoryStorage();
    for (let index = 0; index < MAX_AGENT_ASSIGNMENTS; index += 1) {
      const created = await createAgentAssignmentV1(INPUT, { now: NOW + index, storage });
      expect(created.status).toBe('stored');
    }
    await expect(createAgentAssignmentV1(INPUT, { now: NOW + 999, storage })).resolves.toEqual({
      status: 'at-capacity',
    });
    const listed = await listAgentAssignmentsV1(storage);
    expect(listed.status).toBe('ready');
    if (listed.status === 'ready') expect(listed.assignments).toHaveLength(MAX_AGENT_ASSIGNMENTS);
  });

  it('evicts only the least-recently-updated closed record at the cap', async () => {
    const storage = memoryStorage();
    const first = await storedRecord(storage);
    for (let index = 1; index < MAX_AGENT_ASSIGNMENTS; index += 1) {
      const created = await createAgentAssignmentV1(INPUT, { now: NOW + index, storage });
      expect(created.status).toBe('stored');
    }
    const closed = await setAgentAssignmentLifecycleV1(first, { lifecycle: 'closed', now: NOW + 100 });
    if (!closed.ok) throw new Error('close failed');
    const updated = await updateAgentAssignmentV1(
      { id: first.id, expectedRecordDigest: first.recordDigest, next: closed.record },
      storage,
    );
    expect(updated.status).toBe('updated');
    const created = await createAgentAssignmentV1(INPUT, { now: NOW + 200, storage });
    expect(created.status).toBe('stored');
    const listed = await listAgentAssignmentsV1(storage);
    if (listed.status !== 'ready') throw new Error('list failed');
    expect(listed.assignments).toHaveLength(MAX_AGENT_ASSIGNMENTS);
    expect(listed.assignments.some((record) => record.id === first.id)).toBe(false);
  });
});

describe('updateAgentAssignmentV1', () => {
  it('applies a legal successor under a matching digest', async () => {
    const storage = memoryStorage();
    const record = await storedRecord(storage);
    const appended = await appendPendingAgentAssignmentSegmentV1(record, { now: NOW + 1_000 });
    if (!appended.ok) throw new Error('append failed');
    const updated = await updateAgentAssignmentV1(
      { id: record.id, expectedRecordDigest: record.recordDigest, next: appended.record },
      storage,
    );
    expect(updated).toEqual({ status: 'updated', record: appended.record });
    const listed = await listAgentAssignmentsV1(storage);
    expect(listed).toEqual({ status: 'ready', assignments: [appended.record] });
  });

  it('returns conflict on a stale digest and not-found on an unknown id', async () => {
    const storage = memoryStorage();
    const record = await storedRecord(storage);
    const appended = await appendPendingAgentAssignmentSegmentV1(record, { now: NOW + 1_000 });
    if (!appended.ok) throw new Error('append failed');
    await expect(updateAgentAssignmentV1(
      { id: record.id, expectedRecordDigest: 'f'.repeat(64), next: appended.record },
      storage,
    )).resolves.toEqual({ status: 'conflict' });
    await expect(updateAgentAssignmentV1(
      { id: 'assignment-00000000-0000-4000-8000-00000000dead', expectedRecordDigest: record.recordDigest, next: appended.record },
      storage,
    )).resolves.toEqual({ status: 'not-found' });
  });

  // Mutation M2 target: the append-only prefix discipline, held end-to-end at
  // the store surface. The rewritten chain is a validly sealed record on its
  // own — only the successor check can refuse it.
  it('refuses a rewritten segment prefix as invalid-transition', async () => {
    const storage = memoryStorage();
    const record = await storedRecord(storage);
    const appended = await appendPendingAgentAssignmentSegmentV1(record, { now: NOW + 1_000 });
    if (!appended.ok) throw new Error('append failed');
    const updated = await updateAgentAssignmentV1(
      { id: record.id, expectedRecordDigest: record.recordDigest, next: appended.record },
      storage,
    );
    if (updated.status !== 'updated') throw new Error('update failed');
    const rewrittenChain = await appendPendingAgentAssignmentSegmentV1(record, {
      now: NOW + 1_000,
      segmentId: 'segment-00000000-0000-4000-8000-00000000beef',
    });
    if (!rewrittenChain.ok) throw new Error('rewrite build failed');
    await expect(updateAgentAssignmentV1(
      { id: record.id, expectedRecordDigest: updated.record.recordDigest, next: rewrittenChain.record },
      storage,
    )).resolves.toEqual({ status: 'invalid-transition' });
  });

  it('re-parses the replacement rather than trusting it', async () => {
    const storage = memoryStorage();
    const record = await storedRecord(storage);
    const forged = { ...record, brief: 'forged without a reseal' };
    await expect(updateAgentAssignmentV1(
      { id: record.id, expectedRecordDigest: record.recordDigest, next: forged as AgentAssignmentRecordV1 },
      storage,
    )).resolves.toEqual({ status: 'invalid' });
  });

  it('surfaces a refused write visibly on update too', async () => {
    const storage = memoryStorage();
    const record = await storedRecord(storage);
    const appended = await appendPendingAgentAssignmentSegmentV1(record, { now: NOW + 1_000 });
    if (!appended.ok) throw new Error('append failed');
    const readOnly: Storage = { ...storage, setItem: () => { throw new DOMException('quota', 'QuotaExceededError'); } };
    await expect(updateAgentAssignmentV1(
      { id: record.id, expectedRecordDigest: record.recordDigest, next: appended.record },
      readOnly,
    )).resolves.toEqual({ status: 'write-failed' });
  });
});

describe('deleteAgentAssignmentV1 / clearAllAgentAssignmentsV1', () => {
  it('deletes one assignment permanently', async () => {
    const storage = memoryStorage();
    const record = await storedRecord(storage);
    await expect(deleteAgentAssignmentV1(record.id, storage)).resolves.toEqual({ status: 'deleted' });
    await expect(listAgentAssignmentsV1(storage)).resolves.toEqual({ status: 'ready', assignments: [] });
    await expect(deleteAgentAssignmentV1(record.id, storage)).resolves.toEqual({ status: 'not-found' });
  });

  it('clearAll removes the key outright, including a malformed value', async () => {
    const storage = memoryStorage({ [AGENT_ASSIGNMENT_STORAGE_KEY]: 'not json{' });
    await expect(clearAllAgentAssignmentsV1(storage)).resolves.toEqual({ ok: true });
    expect(storage.getItem(AGENT_ASSIGNMENT_STORAGE_KEY)).toBeNull();
  });
  it('keeps the Assignment when companion cleanup fails and permits an explicit retry', async () => {
    const storage = memoryStorage();
    const record = await storedRecord(storage);
    creativeCleanup.delete.mockRejectedValueOnce(new Error('storage unavailable'));
    await expect(deleteAgentAssignmentV1(record.id, storage)).resolves.toEqual({ status: 'write-failed' });
    expect((await listAgentAssignmentsV1(storage)).status).toBe('ready');
    expect(storage.getItem(AGENT_ASSIGNMENT_STORAGE_KEY)).toContain(record.id);
    await expect(deleteAgentAssignmentV1(record.id, storage)).resolves.toEqual({ status: 'deleted' });
    expect(creativeCleanup.delete).toHaveBeenCalledWith(record.id);
  });
  it('does not report cleared when companion cleanup fails', async () => {
    const storage = memoryStorage({ [AGENT_ASSIGNMENT_STORAGE_KEY]: 'malformed' });
    creativeCleanup.clear.mockRejectedValueOnce(new Error('storage unavailable'));
    await expect(clearAllAgentAssignmentsV1(storage)).resolves.toEqual({ ok: false, code: 'storage-write-failed' });
    expect(storage.getItem(AGENT_ASSIGNMENT_STORAGE_KEY)).toBe('malformed');
  });
});

describe('round-trip', () => {
  it('a stored record survives serialize/parse byte-for-byte', async () => {
    const storage = memoryStorage();
    const record = await storedRecord(storage);
    const raw = JSON.parse(storage.getItem(AGENT_ASSIGNMENT_STORAGE_KEY)!) as { assignments: unknown[] };
    await expect(parseAgentAssignmentRecordV1(raw.assignments[0])).resolves.toEqual(record);
  });
});
