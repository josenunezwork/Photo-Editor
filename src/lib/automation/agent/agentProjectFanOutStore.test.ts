import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { createAgentAssignmentRecordV1 } from './agentAssignmentRecord';
import {
  acceptAgentProjectFanOutCanaryV1,
  confirmAgentProjectFanOutTargetOpenedV1,
  createAgentProjectFanOutRecordV1,
  recordAgentProjectFanOutTargetOutcomeV1,
  reserveAgentProjectFanOutTargetV1,
  stopAgentProjectFanOutV1,
  type AgentProjectFanOutRecordV1,
} from './agentProjectFanOutLedger';
import { createAgentProjectFanOutPlanV1, type AgentProjectFanOutPlanV1 } from './agentProjectFanOutPlan';
import {
  AGENT_PROJECT_FANOUT_DB_NAME,
  AGENT_PROJECT_FANOUT_DB_VERSION,
  AGENT_PROJECT_FANOUT_STORE,
  AgentProjectFanOutStore,
  MAX_AGENT_PROJECT_FANOUTS,
} from './agentProjectFanOutStore';

const NOW = 1_775_200_000_000;
const ASSIGNMENT_ID = 'assignment-00000000-0000-4000-8000-000000000217';

function idFor(ordinal: number): string {
  return `fanout-00000000-0000-4000-8000-${ordinal.toString(16).padStart(12, '0')}`;
}

function documentRef(): LibraryDocumentRef {
  return {
    id: 'doc-a',
    title: 'A',
    width: 100,
    height: 100,
    layerCount: 1,
    thumbnail: null,
    source: { kind: 'snapshot', tileDocumentId: 'tile-a' },
    addedAt: NOW - 20,
  };
}

function project(): LibraryProject {
  return {
    id: 'project-store',
    name: 'Store project',
    createdAt: NOW - 200,
    updatedAt: NOW - 100,
    documents: [documentRef()],
  };
}

let sharedPlan: AgentProjectFanOutPlanV1 | null = null;

async function planFixture(): Promise<AgentProjectFanOutPlanV1> {
  if (sharedPlan) return sharedPlan;
  const assignment = await createAgentAssignmentRecordV1({
    title: 'Store fan-out',
    brief: 'Review this project one photo at a time',
    constraints: [],
    successChecks: [],
    scope: { kind: 'project', projectId: 'project-store' },
  }, { now: NOW, id: ASSIGNMENT_ID });
  if (!assignment.ok) throw new Error(assignment.code);
  const plan = await createAgentProjectFanOutPlanV1({
    assignment: assignment.record,
    project: project(),
    documentRefIds: ['doc-a'],
  }, { createdAt: NOW + 1 });
  if (!plan.ok) throw new Error(plan.code);
  sharedPlan = plan.plan;
  return plan.plan;
}

async function recordFixture(ordinal: number, closed = false): Promise<AgentProjectFanOutRecordV1> {
  const built = await createAgentProjectFanOutRecordV1(await planFixture(), {
    now: NOW + 2 + ordinal,
    id: idFor(ordinal),
  });
  if (!built.ok) throw new Error(built.code);
  if (!closed) return built.record;
  const stopped = await stopAgentProjectFanOutV1(built.record, NOW + 100 + ordinal);
  if (!stopped.ok) throw new Error(stopped.code);
  return stopped.record;
}

async function acceptedRecord(ordinal: number): Promise<AgentProjectFanOutRecordV1> {
  const record = await recordFixture(ordinal);
  const reserved = await reserveAgentProjectFanOutTargetV1(record, { ordinal: 0, reservedAt: NOW + 19 });
  if (!reserved.ok) throw new Error(reserved.code);
  const opened = await confirmAgentProjectFanOutTargetOpenedV1(reserved.record, { ordinal: 0, openedAt: NOW + 20 });
  if (!opened.ok) throw new Error(opened.code);
  const witnessed = await recordAgentProjectFanOutTargetOutcomeV1(opened.record, {
    ordinal: 0,
    runKey: `run-${ordinal}`,
    terminalStatus: 'finished',
    endedAt: NOW + 30,
  });
  if (!witnessed.ok) throw new Error(witnessed.code);
  const accepted = await acceptAgentProjectFanOutCanaryV1(witnessed.record, NOW + 40);
  if (!accepted.ok) throw new Error(accepted.code);
  return accepted.record;
}

async function putRawRow(factory: IDBFactory, row: unknown): Promise<void> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(AGENT_PROJECT_FANOUT_DB_NAME, AGENT_PROJECT_FANOUT_DB_VERSION);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(AGENT_PROJECT_FANOUT_STORE, 'readwrite');
    tx.objectStore(AGENT_PROJECT_FANOUT_STORE).put(row);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

describe('agent project fan-out store', () => {
  let factory: IDBFactory;
  let store: AgentProjectFanOutStore;

  beforeEach(() => {
    factory = new IDBFactory();
    store = new AgentProjectFanOutStore({ indexedDb: factory });
  });

  it('creates the exact v1 store and byUpdatedAt index', async () => {
    expect(AGENT_PROJECT_FANOUT_DB_VERSION).toBe(1);
    expect((await store.list()).status).toBe('listed');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(AGENT_PROJECT_FANOUT_DB_NAME, AGENT_PROJECT_FANOUT_DB_VERSION);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const tx = db.transaction(AGENT_PROJECT_FANOUT_STORE, 'readonly');
    expect(tx.objectStore(AGENT_PROJECT_FANOUT_STORE).keyPath).toBe('id');
    expect([...tx.objectStore(AGENT_PROJECT_FANOUT_STORE).indexNames]).toContain('byUpdatedAt');
    db.close();
  });

  it('stores, loads, and lists only parsed digest-sealed records', async () => {
    const record = await recordFixture(1);
    await expect(store.create(record)).resolves.toEqual({ status: 'stored', record, evictedIds: [] });
    await expect(store.load(record.id)).resolves.toEqual({ status: 'loaded', record });
    await expect(store.list()).resolves.toEqual({ status: 'listed', records: [record] });
    await expect(store.create(record)).resolves.toEqual({ status: 'duplicate' });
  });

  it('uses optimistic digest CAS for a monotone update', async () => {
    const record = await recordFixture(2);
    expect((await store.create(record)).status).toBe('stored');
    const reserved = await reserveAgentProjectFanOutTargetV1(record, { ordinal: 0, reservedAt: NOW + 20 });
    if (!reserved.ok) throw new Error(reserved.code);
    await expect(store.update({
      id: record.id,
      expectedRecordDigest: record.recordDigest,
      next: reserved.record,
    })).resolves.toEqual({ status: 'updated', record: reserved.record });
    await expect(store.update({
      id: record.id,
      expectedRecordDigest: record.recordDigest,
      next: reserved.record,
    })).resolves.toEqual({ status: 'conflict' });
  });

  it('rejects a non-monotone terminal-row or lifecycle rewrite', async () => {
    const active = await acceptedRecord(3);
    const closed = await stopAgentProjectFanOutV1(active, NOW + 50);
    if (!closed.ok) throw new Error(closed.code);
    expect((await store.create(closed.record)).status).toBe('stored');
    await expect(store.update({
      id: closed.record.id,
      expectedRecordDigest: closed.record.recordDigest,
      next: active,
    })).resolves.toEqual({ status: 'invalid-transition' });
  });

  it('evicts only the least-recently-updated closed record at the literal cap', async () => {
    expect(MAX_AGENT_PROJECT_FANOUTS).toBe(20);
    for (let ordinal = 1; ordinal <= MAX_AGENT_PROJECT_FANOUTS; ordinal += 1) {
      const created = await store.create(await recordFixture(ordinal, true));
      expect(created.status).toBe('stored');
    }
    const replacement = await recordFixture(MAX_AGENT_PROJECT_FANOUTS + 1);
    const created = await store.create(replacement);
    expect(created).toMatchObject({ status: 'stored', evictedIds: [idFor(1)] });
    await expect(store.load(idFor(1))).resolves.toEqual({ status: 'not-found' });
    expect((await store.load(replacement.id)).status).toBe('loaded');
  });

  it('returns at-capacity rather than evicting live delegated work', async () => {
    for (let ordinal = 1; ordinal <= MAX_AGENT_PROJECT_FANOUTS; ordinal += 1) {
      expect((await store.create(await recordFixture(ordinal))).status).toBe('stored');
    }
    await expect(store.create(await recordFixture(MAX_AGENT_PROJECT_FANOUTS + 1)))
      .resolves.toEqual({ status: 'at-capacity' });
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error(listed.status);
    expect(listed.records).toHaveLength(MAX_AGENT_PROJECT_FANOUTS);
    expect(listed.records.every((record) => record.lifecycle === 'active')).toBe(true);
  });

  it('refuses capacity eviction when a live row has an unauthenticated closed lifecycle', async () => {
    const records: AgentProjectFanOutRecordV1[] = [];
    for (let ordinal = 1; ordinal <= MAX_AGENT_PROJECT_FANOUTS; ordinal += 1) {
      const record = await recordFixture(ordinal);
      records.push(record);
      expect((await store.create(record)).status).toBe('stored');
    }
    const tampered = { ...records[0]!, lifecycle: 'closed' };
    await putRawRow(factory, tampered);
    const replacement = await recordFixture(MAX_AGENT_PROJECT_FANOUTS + 1);
    await expect(store.create(replacement)).resolves.toEqual({
      status: 'corrupt',
      reason: 'Stored project fan-out ledger is malformed.',
    });
    await expect(store.load(tampered.id)).resolves.toEqual({
      status: 'corrupt',
      reason: 'Stored project fan-out record is invalid.',
    });
    await expect(store.load(replacement.id)).resolves.toEqual({ status: 'not-found' });
  });

  it('does not repair a corrupt current row during a CAS update', async () => {
    const record = await recordFixture(22);
    expect((await store.create(record)).status).toBe('stored');
    const reserved = await reserveAgentProjectFanOutTargetV1(record, { ordinal: 0, reservedAt: NOW + 20 });
    if (!reserved.ok) throw new Error(reserved.code);
    await putRawRow(factory, {
      ...record,
      plan: { ...record.plan, projectId: 'project-tampered-without-resealing' },
    });
    await expect(store.update({
      id: record.id,
      expectedRecordDigest: record.recordDigest,
      next: reserved.record,
    })).resolves.toEqual({
      status: 'corrupt',
      reason: 'Stored project fan-out record is invalid.',
    });
    await expect(store.load(record.id)).resolves.toEqual({
      status: 'corrupt',
      reason: 'Stored project fan-out record is invalid.',
    });
  });

  it('writes nothing when the validated capacity snapshot changes', async () => {
    const first = await recordFixture(23);
    const concurrent = await recordFixture(24);
    const replacement = await recordFixture(25);
    expect((await store.create(first)).status).toBe('stored');
    const realList = store.list.bind(store);
    vi.spyOn(store, 'list').mockImplementationOnce(async () => {
      const snapshot = await realList();
      await putRawRow(factory, concurrent);
      return snapshot;
    });
    await expect(store.create(replacement)).resolves.toEqual({
      status: 'unavailable',
      reason: 'Project fan-out storage changed during the capacity check.',
    });
    expect((await store.load(first.id)).status).toBe('loaded');
    expect((await store.load(concurrent.id)).status).toBe('loaded');
    await expect(store.load(replacement.id)).resolves.toEqual({ status: 'not-found' });
  });

  it('surfaces malformed rows instead of treating them as an empty ledger', async () => {
    expect((await store.create(await recordFixture(4))).status).toBe('stored');
    await putRawRow(factory, { id: idFor(5), lifecycle: 'closed', updatedAt: NOW, recordDigest: 'a'.repeat(64) });
    await expect(store.list()).resolves.toEqual({
      status: 'corrupt',
      reason: 'Stored project fan-out ledger is malformed.',
    });
    await expect(store.load(idFor(5))).resolves.toEqual({
      status: 'corrupt',
      reason: 'Stored project fan-out record is invalid.',
    });
  });

  it('surfaces open failures without throwing or breaking callers', async () => {
    const unavailable = new AgentProjectFanOutStore({
      openDatabase: () => {
        throw new Error('open exploded');
      },
    });
    await expect(unavailable.list()).resolves.toEqual({ status: 'unavailable', reason: 'open exploded' });
    await expect(unavailable.create(await recordFixture(6))).resolves.toEqual({
      status: 'unavailable', reason: 'open exploded',
    });
  });

  it('deletes one record and clears the remaining isolated ledger', async () => {
    const first = await recordFixture(7);
    const second = await recordFixture(8);
    await store.create(first);
    await store.create(second);
    await expect(store.delete(first.id)).resolves.toEqual({ status: 'deleted' });
    await expect(store.delete(first.id)).resolves.toEqual({ status: 'not-found' });
    await expect(store.clearAll()).resolves.toEqual({ status: 'cleared', deleted: 1 });
    await expect(store.list()).resolves.toEqual({ status: 'listed', records: [] });
  });
});
