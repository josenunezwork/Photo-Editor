import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  consumeAgentWorkspaceGoalDraft,
  setAgentWorkspaceComposerOccupied,
} from '@/lib/automation/agent/agentWorkspaceGoalDraft';
import {
  createAgentAssignmentRecordV1,
  setAgentAssignmentLifecycleV1,
  type AgentAssignmentRecordV1,
} from '@/lib/automation/agent/agentAssignmentRecord';
import {
  acceptAgentProjectFanOutCanaryV1,
  confirmAgentProjectFanOutTargetOpenedV1,
  markAgentProjectFanOutTargetRunningV1,
  recordAgentProjectFanOutTargetOutcomeV1,
  rejectAgentProjectFanOutCanaryV1,
  reserveAgentProjectFanOutTargetV1,
  type AgentProjectFanOutRecordV1,
} from '@/lib/automation/agent/project/agentProjectFanOutLedger';
import {
  AgentProjectFanOutStore,
  type AgentProjectFanOutStorePortV1,
} from '@/lib/automation/agent/project/agentProjectFanOutStore';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import {
  advanceProjectFanOut,
  clearProjectFanOutConductorForTests,
  consumeBoundProjectFanOutTarget,
  quarantineProjectFanOutAfterReload,
  recordProjectFanOutTargetOutcome,
  startProjectFanOut,
  type ProjectFanOutOpenDepsV1,
} from './agentProjectFanOutConductor';

const NOW = 1_775_300_000_000;
const ASSIGNMENT_ID = 'assignment-00000000-0000-4000-8000-000000000317';
const FANOUT_ID = 'fanout-00000000-0000-4000-8000-000000000317';
const BRIEF = 'Review each portrait with the same restrained tonal treatment';

function committedResult(documentRefId = 'doc-a') {
  return { opened: true as const, documentRefId };
}

function openedResult(documentRefId = 'doc-a') {
  return {
    prepared: true as const,
    documentRefId,
    commit: vi.fn(() => committedResult(documentRefId)),
    discard: vi.fn(),
  };
}

function snapshotRef(id: string): LibraryDocumentRef {
  return {
    id,
    title: `${id}.png`,
    width: 120,
    height: 90,
    layerCount: 1,
    thumbnail: null,
    source: { kind: 'snapshot', tileDocumentId: `tile-${id}` },
    addedAt: NOW - 20,
  };
}

function project(ids: readonly string[] = ['doc-a', 'doc-b']): LibraryProject {
  return {
    id: 'project-conductor',
    name: 'Conductor project',
    createdAt: NOW - 200,
    updatedAt: NOW - 100,
    documents: ids.map(snapshotRef),
  };
}

async function assignment(
  overrides: Readonly<{ brief?: string; projectId?: string }> = {},
): Promise<AgentAssignmentRecordV1> {
  const built = await createAgentAssignmentRecordV1({
    title: 'Project review',
    brief: overrides.brief ?? BRIEF,
    constraints: [],
    successChecks: [],
    scope: { kind: 'project', projectId: overrides.projectId ?? 'project-conductor' },
  }, { now: NOW, id: ASSIGNMENT_ID });
  if (!built.ok) throw new Error(built.code);
  return built.record;
}

function store(): AgentProjectFanOutStore {
  return new AgentProjectFanOutStore({ indexedDb: new IDBFactory() });
}

interface StartedFixture {
  readonly assignment: AgentAssignmentRecordV1;
  readonly project: LibraryProject;
  readonly record: AgentProjectFanOutRecordV1;
  readonly store: AgentProjectFanOutStore;
}

async function startedFixture(
  ids: readonly string[] = ['doc-a', 'doc-b'],
  sourceProject: LibraryProject = project(ids),
): Promise<StartedFixture> {
  const sourceAssignment = await assignment();
  const targetStore = store();
  const result = await startProjectFanOut({
    assignmentId: sourceAssignment.id,
    projectId: sourceProject.id,
    documentRefIds: ids,
  }, {
    store: targetStore,
    listAssignments: async () => ({ status: 'ready', assignments: [sourceAssignment] }),
    getProject: async () => sourceProject,
    now: () => NOW + 1,
    fanOutId: FANOUT_ID,
  });
  if (result.code !== 'fanout-started') throw new Error(result.code);
  return { assignment: sourceAssignment, project: sourceProject, record: result.record, store: targetStore };
}

function openDeps(
  fixture: StartedFixture,
  overrides: Partial<ProjectFanOutOpenDepsV1> = {},
): ProjectFanOutOpenDepsV1 {
  return {
    store: fixture.store,
    listAssignments: async () => ({ status: 'ready', assignments: [fixture.assignment] }),
    getProject: async () => fixture.project,
    now: () => NOW + 10,
    canAddDocumentTab: () => true,
    prepareFileByMode: vi.fn(async () => openedResult(fixture.project.documents[0]!.id)),
    prepareLibrarySnapshotForTab: vi.fn(async () => openedResult(fixture.project.documents[0]!.id)),
    resolveDocumentFile: vi.fn(async () => null),
    activeDocumentRefId: () => fixture.project.documents[0]!.id,
    publishDraft: vi.fn(),
    openWorkspace: vi.fn(),
    hasLiveRun: () => false,
    hasPendingDraft: () => false,
    isComposerOccupied: () => false,
    ...overrides,
  };
}

async function putTransition(
  targetStore: AgentProjectFanOutStore,
  prior: AgentProjectFanOutRecordV1,
  next: AgentProjectFanOutRecordV1,
): Promise<void> {
  const result = await targetStore.update({
    id: prior.id,
    expectedRecordDigest: prior.recordDigest,
    next,
  });
  if (result.status !== 'updated') throw new Error(result.status);
}

async function reserveAndConfirm(
  record: AgentProjectFanOutRecordV1,
  ordinal: number,
): Promise<AgentProjectFanOutRecordV1> {
  const reserved = await reserveAgentProjectFanOutTargetV1(record, { ordinal, reservedAt: NOW + 1 });
  if (!reserved.ok) throw new Error(reserved.code);
  const opened = await confirmAgentProjectFanOutTargetOpenedV1(reserved.record, { ordinal, openedAt: NOW + 2 });
  if (!opened.ok) throw new Error(opened.code);
  return opened.record;
}

beforeEach(() => {
  consumeAgentWorkspaceGoalDraft();
  setAgentWorkspaceComposerOccupied(false);
  clearProjectFanOutConductorForTests();
});

describe('project fan-out conductor', () => {
  it('creates only a dormant record and starts or drafts nothing', async () => {
    const fixture = await startedFixture();
    expect(fixture.record.items.map((item) => item.status)).toEqual(['pending', 'pending']);
    expect(consumeAgentWorkspaceGoalDraft()).toBeNull();
    expect(consumeBoundProjectFanOutTarget()).toBeNull();
  });

  it('refuses missing, closed, mismatched, or mailbox-unstable Assignments', async () => {
    const sourceProject = project();
    const targetStore = store();
    const sourceAssignment = await assignment();
    const closed = await setAgentAssignmentLifecycleV1(sourceAssignment, { lifecycle: 'closed', now: NOW + 1 });
    if (!closed.ok) throw new Error(closed.code);
    const base = {
      assignmentId: ASSIGNMENT_ID,
      projectId: sourceProject.id,
      documentRefIds: ['doc-a'],
    } as const;
    const deps = { store: targetStore, getProject: async () => sourceProject, fanOutId: FANOUT_ID };

    await expect(startProjectFanOut(base, {
      ...deps, listAssignments: async () => ({ status: 'ready', assignments: [] }),
    })).resolves.toMatchObject({ code: 'assignment-not-found' });
    await expect(startProjectFanOut(base, {
      ...deps, listAssignments: async () => ({ status: 'ready', assignments: [closed.record] }),
    })).resolves.toMatchObject({ code: 'assignment-closed' });
    const mismatched = await assignment({ projectId: 'project-other' });
    await expect(startProjectFanOut(base, {
      ...deps, listAssignments: async () => ({ status: 'ready', assignments: [mismatched] }),
    })).resolves.toMatchObject({ code: 'assignment-scope-mismatch' });
    const unstable = await assignment({ brief: ` ${sourceAssignment.brief}` });
    await expect(startProjectFanOut(base, {
      ...deps,
      listAssignments: async () => ({ status: 'ready', assignments: [unstable] }),
    })).resolves.toMatchObject({ code: 'assignment-brief-unstable' });
  });

  it('persists reserved before opening and confirmed open before drafting the byte-identical brief', async () => {
    const fixture = await startedFixture();
    const events: string[] = [];
    const targetStore: AgentProjectFanOutStorePortV1 = {
      load: (id) => fixture.store.load(id),
      list: () => fixture.store.list(),
      create: (record) => fixture.store.create(record),
      update: async (input) => {
        events.push(`persist:${input.next.items[0]?.status}`);
        return fixture.store.update(input);
      },
    };
    const publishDraft = vi.fn((brief: string) => events.push(`draft:${brief}`));
    const result = await advanceProjectFanOut(FANOUT_ID, openDeps(fixture, {
      store: targetStore,
      prepareLibrarySnapshotForTab: vi.fn(async () => {
        events.push('prepare:snapshot');
        const prepared = openedResult();
        return {
          ...prepared,
          commit: vi.fn(() => {
            events.push('commit:snapshot');
            return committedResult();
          }),
        };
      }),
      publishDraft,
    }));

    expect(result).toEqual({ code: 'target-open', ordinal: 0, documentRefId: 'doc-a' });
    expect(events).toEqual([
      'persist:reserved', 'prepare:snapshot', 'commit:snapshot', 'persist:open',
      `draft:${fixture.assignment.brief}`,
    ]);
    expect(publishDraft).toHaveBeenCalledWith(fixture.assignment.brief);
    expect(consumeBoundProjectFanOutTarget()).toEqual({ fanOutId: FANOUT_ID, ordinal: 0 });
    expect(consumeBoundProjectFanOutTarget()).toBeNull();
  });

  it('uses the real one-shot mailbox without trimming or decorating the stable brief', async () => {
    const fixture = await startedFixture();
    const result = await advanceProjectFanOut(FANOUT_ID, openDeps(fixture, {
      publishDraft: undefined,
    }));
    expect(result.code).toBe('target-open');
    expect(consumeAgentWorkspaceGoalDraft()).toBe(fixture.assignment.brief);
    expect(consumeAgentWorkspaceGoalDraft()).toBeNull();
  });

  it('does not draft after a snapshot explicitly reports that it did not open', async () => {
    const fixture = await startedFixture();
    const publishDraft = vi.fn();
    const result = await advanceProjectFanOut(FANOUT_ID, openDeps(fixture, {
      prepareLibrarySnapshotForTab: async () => ({ prepared: false, reason: 'snapshot missing' }),
      publishDraft,
    }));
    expect(result).toEqual({ code: 'target-unavailable', reason: 'snapshot missing' });
    expect(publishDraft).not.toHaveBeenCalled();
    expect(consumeBoundProjectFanOutTarget()).toBeNull();
    const loaded = await fixture.store.load(FANOUT_ID);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') {
      expect(loaded.record.items[0]).toMatchObject({
        status: 'skipped', openedAt: null, skipReason: 'snapshot-open-refused',
      });
      expect(loaded.record.lifecycle).toBe('closed');
    }
  });

  it('quarantines a mismatched open confirmation without drafting', async () => {
    const fixture = await startedFixture();
    const publishDraft = vi.fn();
    const result = await advanceProjectFanOut(FANOUT_ID, openDeps(fixture, {
      prepareLibrarySnapshotForTab: async () => openedResult('doc-b'),
      publishDraft,
    }));
    expect(result.code).toBe('target-open-uncertain');
    expect(publishDraft).not.toHaveBeenCalled();
    const loaded = await fixture.store.load(FANOUT_ID);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') {
      expect(loaded.record.items[0]).toMatchObject({ status: 'uncertain', openedAt: null });
    }
  });

  it('does not commit after a live run appears during asynchronous preparation', async () => {
    const fixture = await startedFixture();
    let locked = false;
    const commit = vi.fn(() => committedResult());
    const discard = vi.fn();
    const result = await advanceProjectFanOut(FANOUT_ID, openDeps(fixture, {
      hasLiveRun: () => locked,
      prepareLibrarySnapshotForTab: vi.fn(async () => {
        locked = true;
        return { prepared: true as const, documentRefId: 'doc-a', commit, discard };
      }),
    }));
    expect(result.code).toBe('resume-required');
    expect(commit).not.toHaveBeenCalled();
    expect(discard).toHaveBeenCalledOnce();
    const loaded = await fixture.store.load(FANOUT_ID);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') {
      expect(loaded.record.items[0]).toMatchObject({ status: 'uncertain', openedAt: null });
    }
  });

  it('discards preparation when the exact project source changes before commit', async () => {
    const fixture = await startedFixture();
    let changed = false;
    const changedProject: LibraryProject = {
      ...fixture.project,
      documents: [{
        ...fixture.project.documents[0]!,
        source: { kind: 'snapshot', tileDocumentId: 'replacement-tile' },
      }, fixture.project.documents[1]!],
    };
    const commit = vi.fn(() => committedResult());
    const discard = vi.fn();
    const result = await advanceProjectFanOut(FANOUT_ID, openDeps(fixture, {
      getProject: async () => changed ? changedProject : fixture.project,
      prepareLibrarySnapshotForTab: vi.fn(async () => {
        changed = true;
        return { prepared: true as const, documentRefId: 'doc-a', commit, discard };
      }),
    }));
    expect(result.code).toBe('project-changed');
    expect(commit).not.toHaveBeenCalled();
    expect(discard).toHaveBeenCalledOnce();
  });

  it('quarantines a thrown synchronous commit and discards scratch state', async () => {
    const fixture = await startedFixture();
    const commit = vi.fn(() => { throw new Error('commit acknowledgement lost'); });
    const discard = vi.fn();
    const publishDraft = vi.fn();
    const result = await advanceProjectFanOut(FANOUT_ID, openDeps(fixture, {
      prepareLibrarySnapshotForTab: async () => ({
        prepared: true, documentRefId: 'doc-a', commit, discard,
      }),
      publishDraft,
    }));
    expect(result.code).toBe('target-open-uncertain');
    expect(commit).toHaveBeenCalledOnce();
    expect(discard).toHaveBeenCalledOnce();
    expect(publishDraft).not.toHaveBeenCalled();
  });

  it('quarantines a mismatched commit receipt and discards scratch state', async () => {
    const fixture = await startedFixture();
    const commit = vi.fn(() => committedResult('doc-b'));
    const discard = vi.fn();
    const publishDraft = vi.fn();
    const result = await advanceProjectFanOut(FANOUT_ID, openDeps(fixture, {
      prepareLibrarySnapshotForTab: async () => ({
        prepared: true, documentRefId: 'doc-a', commit, discard,
      }),
      publishDraft,
    }));
    expect(result.code).toBe('target-open-uncertain');
    expect(commit).toHaveBeenCalledOnce();
    expect(discard).toHaveBeenCalledOnce();
    expect(publishDraft).not.toHaveBeenCalled();
  });

  it('publishes nothing when the active document changes during confirmed-open persistence', async () => {
    const fixture = await startedFixture();
    const publishDraft = vi.fn();
    const openDocument = vi.fn(async () => openedResult());
    const result = await advanceProjectFanOut(FANOUT_ID, openDeps(fixture, {
      prepareLibrarySnapshotForTab: openDocument,
      activeDocumentRefId: () => 'doc-b',
      publishDraft,
    }));
    expect(result.code).toBe('target-open-uncertain');
    expect(openDocument).toHaveBeenCalledOnce();
    expect(publishDraft).not.toHaveBeenCalled();
    const loaded = await fixture.store.load(FANOUT_ID);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') {
      expect(loaded.record.items[0]).toMatchObject({ status: 'uncertain', openedAt: NOW + 10 });
    }
  });

  it('rechecks the Assignment after confirmed-open persistence before drafting', async () => {
    const fixture = await startedFixture();
    const changed = await assignment({ brief: 'A changed goal after the document opened' });
    let assignmentReads = 0;
    const publishDraft = vi.fn();
    const result = await advanceProjectFanOut(FANOUT_ID, openDeps(fixture, {
      listAssignments: async () => {
        assignmentReads += 1;
        return { status: 'ready', assignments: [assignmentReads >= 4 ? changed : fixture.assignment] };
      },
      publishDraft,
    }));
    expect(result.code).toBe('assignment-changed');
    expect(assignmentReads).toBe(4);
    expect(publishDraft).not.toHaveBeenCalled();
    const loaded = await fixture.store.load(FANOUT_ID);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') expect(loaded.record.items[0]?.status).toBe('uncertain');
  });

  it('treats a thrown non-mutating preparation as unavailable and never retries a closed canary', async () => {
    const fixture = await startedFixture();
    const publishDraft = vi.fn();
    await expect(advanceProjectFanOut(FANOUT_ID, openDeps(fixture, {
      prepareLibrarySnapshotForTab: async () => { throw new Error('preparation failed'); },
      publishDraft,
    }))).resolves.toMatchObject({ code: 'target-unavailable' });
    clearProjectFanOutConductorForTests();
    const openAgain = vi.fn(async () => openedResult());
    await expect(advanceProjectFanOut(FANOUT_ID, openDeps(fixture, {
      prepareLibrarySnapshotForTab: openAgain,
      publishDraft,
    }))).resolves.toMatchObject({ code: 'fanout-closed' });
    expect(openAgain).not.toHaveBeenCalled();
    expect(publishDraft).not.toHaveBeenCalled();
  });

  it('refuses ordinal one when a completed canary lacks the explicit acceptance decision', async () => {
    const fixture = await startedFixture();
    const opened = await reserveAndConfirm(fixture.record, 0);
    const witnessed = await recordAgentProjectFanOutTargetOutcomeV1(opened, {
      ordinal: 0,
      runKey: 'run-canary',
      terminalStatus: 'finished',
      endedAt: NOW + 3,
    });
    if (!witnessed.ok) throw new Error(witnessed.code);
    const accepted = await acceptAgentProjectFanOutCanaryV1(witnessed.record, NOW + 4);
    if (!accepted.ok) throw new Error(accepted.code);
    // A storage port must return parsed records. This deliberately emulates
    // the crash-point shape relevant to the conductor guard: terminal canary,
    // pending decision. The pure parser/ledger tests own digest rejection.
    const pendingDecision = { ...accepted.record, canaryDecision: 'pending' as const };
    const guardedStore: AgentProjectFanOutStorePortV1 = {
      load: async () => ({ status: 'loaded', record: pendingDecision }),
      list: () => fixture.store.list(),
      create: (record) => fixture.store.create(record),
      update: async () => ({ status: 'conflict' }),
    };
    const openDocument = vi.fn(async () => openedResult());
    const result = await advanceProjectFanOut(FANOUT_ID, openDeps(fixture, {
      store: guardedStore,
      prepareLibrarySnapshotForTab: openDocument,
    }));
    expect(result.code).toBe('canary-not-accepted');
    expect(openDocument).not.toHaveBeenCalled();
  });

  it.each(['reserved', 'open', 'running'] as const)(
    'reload-quarantines a persisted %s row before document or draft effects',
    async (status) => {
      const fixture = await startedFixture();
      const reserved = await reserveAgentProjectFanOutTargetV1(fixture.record, {
        ordinal: 0,
        reservedAt: NOW + 1,
      });
      if (!reserved.ok) throw new Error(reserved.code);
      await putTransition(fixture.store, fixture.record, reserved.record);
      let seeded = reserved.record;
      if (status !== 'reserved') {
        const opened = await confirmAgentProjectFanOutTargetOpenedV1(seeded, { ordinal: 0, openedAt: NOW + 2 });
        if (!opened.ok) throw new Error(opened.code);
        await putTransition(fixture.store, seeded, opened.record);
        seeded = opened.record;
      }
      if (status === 'running') {
        const running = await markAgentProjectFanOutTargetRunningV1(seeded, { ordinal: 0, updatedAt: NOW + 3 });
        if (!running.ok) throw new Error(running.code);
        await putTransition(fixture.store, seeded, running.record);
        seeded = running.record;
      }
      clearProjectFanOutConductorForTests();
      const openDocument = vi.fn(async () => openedResult());
      const publishDraft = vi.fn();
      await expect(quarantineProjectFanOutAfterReload(FANOUT_ID, {
        store: fixture.store,
        now: () => NOW + 4,
      })).resolves.toEqual({ code: 'fanout-quarantined', ordinal: 0 });
      const quarantined = await fixture.store.load(FANOUT_ID);
      expect(quarantined.status).toBe('loaded');
      if (quarantined.status === 'loaded') {
        expect(quarantined.record.items[0]).toMatchObject({
          status: 'uncertain', openedAt: status === 'reserved' ? null : NOW + 2,
        });
      }
      const result = await advanceProjectFanOut(FANOUT_ID, openDeps(fixture, {
        prepareLibrarySnapshotForTab: openDocument,
        publishDraft,
      }));
      expect(result.code).toBe('uncertain-target-blocks-advance');
      expect(openDocument).not.toHaveBeenCalled();
      expect(publishDraft).not.toHaveBeenCalled();
    },
  );

  it('refuses a deep-cloned project whose later target disappeared before opening the still-present canary', async () => {
    const fixture = await startedFixture();
    const changedProject: LibraryProject = {
      ...fixture.project,
      documents: [snapshotRef('doc-a')],
    };
    const openDocument = vi.fn(async () => openedResult());
    const result = await advanceProjectFanOut(FANOUT_ID, openDeps(fixture, {
      getProject: async () => changedProject,
      prepareLibrarySnapshotForTab: openDocument,
    }));
    expect(result.code).toBe('project-changed');
    expect(openDocument).not.toHaveBeenCalled();
  });

  it('refuses tab capacity before reserving or opening a target', async () => {
    const fixture = await startedFixture();
    const openDocument = vi.fn(async () => openedResult());
    const result = await advanceProjectFanOut(FANOUT_ID, openDeps(fixture, {
      canAddDocumentTab: () => false,
      prepareLibrarySnapshotForTab: openDocument,
    }));
    expect(result.code).toBe('tab-capacity');
    expect(openDocument).not.toHaveBeenCalled();
    const loaded = await fixture.store.load(FANOUT_ID);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') expect(loaded.record.items.map((item) => item.status)).toEqual(['pending', 'pending']);
  });

  it('refuses a live run before changing the active document', async () => {
    const fixture = await startedFixture();
    const openDocument = vi.fn(async () => openedResult());
    const result = await advanceProjectFanOut(FANOUT_ID, openDeps(fixture, {
      hasLiveRun: () => true,
      prepareLibrarySnapshotForTab: openDocument,
    }));
    expect(result.code).toBe('resume-required');
    expect(openDocument).not.toHaveBeenCalled();
  });

  it.each([
    ['pending draft', { hasPendingDraft: () => true }],
    ['occupied composer', { isComposerOccupied: () => true }],
  ] as const)('refuses an existing %s before changing the active document', async (_label, guard) => {
    const fixture = await startedFixture();
    const openDocument = vi.fn(async () => openedResult());
    const result = await advanceProjectFanOut(FANOUT_ID, openDeps(fixture, {
      ...guard,
      prepareLibrarySnapshotForTab: openDocument,
    }));
    expect(result.code).toBe('resume-required');
    expect(openDocument).not.toHaveBeenCalled();
  });

  it.each(['live run', 'pending draft', 'occupied composer'] as const)(
    'does not open when a %s appears while the reservation CAS is pending',
    async (lockKind) => {
      const fixture = await startedFixture();
      let locked = false;
      let updates = 0;
      const guardedStore: AgentProjectFanOutStorePortV1 = {
        load: (id) => fixture.store.load(id),
        list: () => fixture.store.list(),
        create: (record) => fixture.store.create(record),
        update: async (input) => {
          const result = await fixture.store.update(input);
          if (updates === 0) locked = true;
          updates += 1;
          return result;
        },
      };
      const openDocument = vi.fn(async () => openedResult());
      const publishDraft = vi.fn();
      const result = await advanceProjectFanOut(FANOUT_ID, openDeps(fixture, {
        store: guardedStore,
        hasLiveRun: () => lockKind === 'live run' && locked,
        hasPendingDraft: () => lockKind === 'pending draft' && locked,
        isComposerOccupied: () => lockKind === 'occupied composer' && locked,
        prepareLibrarySnapshotForTab: openDocument,
        publishDraft,
      }));
      expect(result.code).toBe('resume-required');
      expect(openDocument).not.toHaveBeenCalled();
      expect(publishDraft).not.toHaveBeenCalled();
      const loaded = await fixture.store.load(FANOUT_ID);
      expect(loaded.status).toBe('loaded');
      if (loaded.status === 'loaded') {
        expect(loaded.record.items[0]).toMatchObject({ status: 'uncertain', openedAt: null });
      }
    },
  );

  it('does not open when tab capacity is consumed while the reservation CAS is pending', async () => {
    const fixture = await startedFixture();
    let capacityChecks = 0;
    const openDocument = vi.fn(async () => openedResult());
    const result = await advanceProjectFanOut(FANOUT_ID, openDeps(fixture, {
      canAddDocumentTab: () => {
        capacityChecks += 1;
        return capacityChecks === 1;
      },
      prepareLibrarySnapshotForTab: openDocument,
    }));
    expect(result.code).toBe('tab-capacity');
    expect(openDocument).not.toHaveBeenCalled();
    const loaded = await fixture.store.load(FANOUT_ID);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') {
      expect(loaded.record.items[0]).toMatchObject({ status: 'uncertain', openedAt: null });
    }
  });

  it('rechecks the run guard after handle resolution and before reservation or open', async () => {
    const handleProject: LibraryProject = {
      ...project(['doc-a']),
      documents: [{
        ...snapshotRef('doc-a'),
        source: { kind: 'handle', handle: {} as FileSystemFileHandle },
      }],
    };
    const fixture = await startedFixture(['doc-a'], handleProject);
    let locked = false;
    const file = {} as File;
    const prepareFileByMode = vi.fn(async () => openedResult());
    const result = await advanceProjectFanOut(FANOUT_ID, openDeps(fixture, {
      resolveDocumentFile: vi.fn(async () => {
        locked = true;
        return file;
      }),
      hasLiveRun: () => locked,
      prepareFileByMode,
    }));
    expect(result.code).toBe('resume-required');
    expect(prepareFileByMode).not.toHaveBeenCalled();
    const loaded = await fixture.store.load(FANOUT_ID);
    expect(loaded).toMatchObject({
      status: 'loaded', record: { items: [{ status: 'pending', openedAt: null }] },
    });
  });

  it('refuses a changed Assignment digest before opening', async () => {
    const fixture = await startedFixture();
    const changed = await assignment({ brief: 'A different operator-authored goal' });
    const openDocument = vi.fn(async () => openedResult());
    const result = await advanceProjectFanOut(FANOUT_ID, openDeps(fixture, {
      listAssignments: async () => ({ status: 'ready', assignments: [changed] }),
      prepareLibrarySnapshotForTab: openDocument,
    }));
    expect(result.code).toBe('assignment-changed');
    expect(openDocument).not.toHaveBeenCalled();
  });

  it('surfaces a reservation CAS conflict before opening', async () => {
    const fixture = await startedFixture();
    const openDocument = vi.fn(async () => openedResult());
    const conflictStore: AgentProjectFanOutStorePortV1 = {
      load: (id) => fixture.store.load(id),
      list: () => fixture.store.list(),
      create: (record) => fixture.store.create(record),
      update: async () => ({ status: 'conflict' }),
    };
    const result = await advanceProjectFanOut(FANOUT_ID, openDeps(fixture, {
      store: conflictStore,
      prepareLibrarySnapshotForTab: openDocument,
    }));
    expect(result.code).toBe('fanout-conflict');
    expect(openDocument).not.toHaveBeenCalled();
  });

  it('publishes nothing when confirmed-open persistence conflicts', async () => {
    const fixture = await startedFixture();
    let updates = 0;
    const conflictOnConfirmation: AgentProjectFanOutStorePortV1 = {
      load: (id) => fixture.store.load(id),
      list: () => fixture.store.list(),
      create: (record) => fixture.store.create(record),
      update: async (input) => {
        updates += 1;
        if (updates === 2) return { status: 'conflict' as const };
        return fixture.store.update(input);
      },
    };
    const publishDraft = vi.fn();
    const result = await advanceProjectFanOut(FANOUT_ID, openDeps(fixture, {
      store: conflictOnConfirmation,
      publishDraft,
    }));
    expect(result.code).toBe('target-open-uncertain');
    expect(publishDraft).not.toHaveBeenCalled();
    expect(consumeBoundProjectFanOutTarget()).toBeNull();
  });

  it('a rejected canary keeps every later target closed to traversal', async () => {
    const fixture = await startedFixture();
    const reserved = await reserveAgentProjectFanOutTargetV1(fixture.record, { ordinal: 0, reservedAt: NOW + 1 });
    if (!reserved.ok) throw new Error(reserved.code);
    await putTransition(fixture.store, fixture.record, reserved.record);
    const opened = await confirmAgentProjectFanOutTargetOpenedV1(reserved.record, { ordinal: 0, openedAt: NOW + 2 });
    if (!opened.ok) throw new Error(opened.code);
    await putTransition(fixture.store, reserved.record, opened.record);
    const witnessed = await recordAgentProjectFanOutTargetOutcomeV1(opened.record, {
      ordinal: 0,
      runKey: 'run-canary',
      terminalStatus: 'finished',
      endedAt: NOW + 3,
    });
    if (!witnessed.ok) throw new Error(witnessed.code);
    await putTransition(fixture.store, opened.record, witnessed.record);
    const rejected = await rejectAgentProjectFanOutCanaryV1(witnessed.record, NOW + 4);
    if (!rejected.ok) throw new Error(rejected.code);
    await putTransition(fixture.store, witnessed.record, rejected.record);
    const openDocument = vi.fn(async () => openedResult('doc-b'));
    const publishDraft = vi.fn();
    const result = await advanceProjectFanOut(FANOUT_ID, openDeps(fixture, {
      prepareLibrarySnapshotForTab: openDocument,
      publishDraft,
    }));
    expect(result.code).toBe('fanout-closed');
    expect(openDocument).not.toHaveBeenCalled();
    expect(publishDraft).not.toHaveBeenCalled();
    expect(rejected.record.items.slice(1).every((target) => target.status === 'pending')).toBe(true);
  });

  it('records a terminal witness best-effort without treating it as human review', async () => {
    const fixture = await startedFixture(['doc-a']);
    await expect(advanceProjectFanOut(FANOUT_ID, openDeps(fixture))).resolves.toMatchObject({ code: 'target-open' });
    recordProjectFanOutTargetOutcome({
      fanOutId: FANOUT_ID,
      ordinal: 0,
      runKey: 'run-conductor',
      terminalStatus: 'finished',
      endedAt: NOW + 20,
    }, { store: fixture.store });
    await vi.waitFor(async () => {
      const loaded = await fixture.store.load(FANOUT_ID);
      expect(loaded).toMatchObject({
        status: 'loaded',
        record: { items: [{ status: 'awaiting-review', runKey: 'run-conductor', terminalStatus: 'finished' }] },
      });
    });
  });
});
