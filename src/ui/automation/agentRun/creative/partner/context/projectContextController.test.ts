import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pngFixture } from '@/lib/referenceImages/testFixtures';
import { sha256Blob } from '@/lib/automation/core/digest';
import type { CreativeProjectExampleV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import type { ProjectContextPayloadV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { loadProjectStrict, runCreativeExampleTransactionV1, saveProject } from '@/lib/library/libraryDb';
import { loadCreativeExamplesV1 } from '@/lib/library/creativeExampleDb';
import { deleteProjectContextRecordV1, forgetProjectContextV1, loadProjectContextV1, saveProjectContextRecordV1,
  saveProjectDirectionWithExampleV1, withCurrentProjectContextV1 } from '@/lib/library/creativeContinuityDb';
import { CONTEXT_COPY } from './contextCopy';
import { createProjectContextController, type ProjectContextController, type ProjectContextControllerOptions } from './projectContextController';

const owners: ProjectContextController[] = [];
const written: ProjectContextPayloadV1 = { version: 'project-context-payload-v1', scope: 'project', kind: 'veto', origin: 'written', text: 'No orange skin', reference: null };
let example: CreativeProjectExampleV1;
beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 2, height: 2, close: vi.fn() })));
  await saveProject({ id: 'project', name: 'Evening Portraits', createdAt: 1, updatedAt: 1, documents: [],
    brief: { objective: 'Natural light', keep: [], avoid: [], successChecks: [], updatedAt: 1 } });
  example = { version: 'creative-project-example-v1', id: 'example', projectId: 'project', assignmentId: 'assignment',
    sourceDigest: 'a'.repeat(64), sourceGeneration: 1, candidateId: 'candidate', treatment: { templateId: 'temperature-v1', temperaturePermille: 180 },
    previewDigest: await sha256Blob(pngFixture()), createdAt: 1 };
});
afterEach(() => { for (const owner of owners.splice(0)) owner.dispose(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
function controller() {
  const installContext = vi.fn<ProjectContextControllerOptions['installContext']>(() => true), invalidateContext = vi.fn(), isCurrent = vi.fn(() => true);
  const captureDirection = vi.fn(async () => ({ example, preview: pngFixture(), isCurrent }));
  const owner = createProjectContextController({ projectId: 'project', assignmentId: 'assignment', installContext, invalidateContext, captureDirection });
  owners.push(owner);
  return { owner, installContext, invalidateContext, captureDirection, isCurrent };
}

describe('project Context controller with actual Library transactions', () => {
  it('reopens saved written context inertly and installs only an explicitly selected live ticket', async () => {
    const input = controller();
    await input.owner.refresh();
    expect(input.installContext).not.toHaveBeenCalled();
    expect(input.captureDirection).not.toHaveBeenCalled();
    expect(await input.owner.save(written, 'written')).toBe(true);
    const reopened = controller(); await reopened.owner.refresh();
    expect(reopened.owner.getSnapshot().inventory).toMatchObject({ code: 'ready', records: [{ id: 'written', payload: written, disposition: 'unresolved' }] });
    expect(reopened.owner.getSnapshot().includedManifest).toBeNull();
    expect(reopened.installContext).not.toHaveBeenCalled();
    expect(await reopened.owner.setIncluded(reopened.owner.getSnapshot().dependencies.written!, true)).toBe(true);
    expect(reopened.installContext).toHaveBeenCalledOnce();
    const installed = reopened.installContext.mock.calls[0]!;
    if (installed[0] === null) throw new Error('Expected selected context installation.');
    const [manifest, ticket] = installed;
    expect(installed[4]).toMatchObject({ manifestDigest: manifest.manifestDigest,
      entries: [{ payload: written, temperaturePermille: null }] });
    expect(await withCurrentProjectContextV1(ticket, manifest.manifestDigest, () => 'checked')).toMatchObject({ status: 'action-ran', value: 'checked' });
    expect(reopened.owner.getSnapshot()).not.toHaveProperty('ticket');
  });

  it('captures only on request and saves preview plus named direction atomically', async () => {
    const input = controller(); await input.owner.refresh();
    expect(await input.owner.prepareDirection()).toBe(true);
    expect(input.captureDirection).toHaveBeenCalledOnce();
    expect(await loadProjectContextV1('project')).toMatchObject({ code: 'ready', records: [] });
    input.owner.setDirectionName('Soft amber');
    expect(await input.owner.saveDirection(input.owner.getSnapshot().direction!)).toBe(true);
    expect(await loadProjectContextV1('project')).toMatchObject({ code: 'ready', records: [{ payload: { name: 'Soft amber', reference: { exampleId: 'example' } } }] });
    expect(await loadCreativeExamplesV1('project')).toMatchObject({ code: 'ready', examples: [{ example }] });
    expect(input.owner.getSnapshot().direction).toBeNull();
    expect(input.installContext).not.toHaveBeenCalled();
  });

  it('keeps the name and saves neither row when the atomic transaction fails', async () => {
    const input = controller(); await input.owner.refresh(); await input.owner.prepareDirection(); input.owner.setDirectionName('Soft amber');
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(() => { throw new Error('quota interruption'); });
    expect(await input.owner.saveDirection(input.owner.getSnapshot().direction!)).toBe(false);
    expect(input.owner.getSnapshot()).toMatchObject({ direction: { name: 'Soft amber' }, outcome: { code: 'refused' } });
    expect(await loadProjectContextV1('project')).toMatchObject({ code: 'ready', records: [] });
    expect(await loadCreativeExamplesV1('project')).toMatchObject({ code: 'ready', examples: [] });
  });

  it('refuses a captured candidate that changed before the named save', async () => {
    const input = controller(); await input.owner.refresh(); await input.owner.prepareDirection(); input.owner.setDirectionName('Soft amber');
    input.isCurrent.mockReturnValue(false);
    expect(await input.owner.saveDirection(input.owner.getSnapshot().direction!)).toBe(false);
    expect(input.owner.getSnapshot().failure).toBe('stale');
    expect(await loadCreativeExamplesV1('project')).toMatchObject({ code: 'ready', examples: [] });
  });

  it('withdraws local inclusion before delete awaits storage and retires the old ticket', async () => {
    const input = controller(); await input.owner.refresh(); await input.owner.save(written, 'written');
    const dependency = input.owner.getSnapshot().dependencies.written!;
    await input.owner.setIncluded(dependency, true);
    const installed = input.installContext.mock.calls[0]!;
    if (installed[0] === null) throw new Error('Expected selected context installation.');
    const [manifest, ticket] = installed;
    const deleting = input.owner.delete(dependency);
    expect(input.invalidateContext).toHaveBeenCalledOnce();
    expect(input.owner.getSnapshot().includedManifest).toBeNull();
    expect(await deleting).toBe(true);
    expect(await withCurrentProjectContextV1(ticket, manifest.manifestDigest, () => true)).toMatchObject({ status: 'stale' });
    expect(input.owner.getSnapshot().selectedRecordIds).toEqual([]);
  });

  it('detects another tab deleting selected context on refresh', async () => {
    const input = controller(); await input.owner.refresh(); await input.owner.save(written, 'written');
    await input.owner.setIncluded(input.owner.getSnapshot().dependencies.written!, true);
    const inventory = input.owner.getSnapshot().inventory;
    if (inventory?.code !== 'ready') throw new Error('Missing inventory');
    await deleteProjectContextRecordV1({ projectId: 'project', id: 'written', expectedProjectRevision: inventory.projectRevision, expectedRevision: 1 });
    await input.owner.refresh();
    expect(input.invalidateContext).toHaveBeenCalledOnce();
    expect(input.owner.getSnapshot()).toMatchObject({ includedManifest: null, selectedRecordIds: [], includeBrief: false, failure: 'stale' });
  });

  it('Start Fresh omits without deleting; global companion erase retains the authored brief', async () => {
    const input = controller(); await input.owner.refresh(); await input.owner.save(written, 'written'); await input.owner.includeAll();
    await input.owner.startFresh();
    expect(input.owner.getSnapshot()).toMatchObject({ includedManifest: null, selectedRecordIds: [], includeBrief: false });
    expect(await loadProjectContextV1('project')).toMatchObject({ code: 'ready', records: [{ id: 'written' }] });
    expect(await input.owner.eraseAllCompanionContext()).toBe(true);
    expect(await loadProjectStrict('project')).toMatchObject({ brief: { objective: 'Natural light' }, documents: [] });
    expect(await loadProjectContextV1('project')).toMatchObject({ code: 'ready', records: [] });
    expect(input.owner.getSnapshot().notice).toBe('erased');
  });

  it('local reference selection allocates no durable example and removal releases its view', async () => {
    const input = controller(); await input.owner.refresh();
    expect(await input.owner.selectLocalReference(pngFixture())).toBe(true);
    expect(input.owner.getSnapshot().localReference).not.toBeNull();
    expect(await loadCreativeExamplesV1('project')).toMatchObject({ code: 'ready', examples: [] });
    input.owner.removeLocalReference();
    expect(input.owner.getSnapshot()).toMatchObject({ localReference: null, localReferenceUrl: null });
  });

  it('does not claim inclusion when the actual assignment host rejects the installation', async () => {
    const input = controller(); await input.owner.refresh(); await input.owner.save(written, 'written');
    input.installContext.mockReturnValue(false);
    expect(await input.owner.includeAll()).toBe(false);
    expect(input.owner.getSnapshot()).toMatchObject({ includedManifest: null, failure: 'stale' });
  });

  it('rereads a reviewed handoff selection and refuses it after its stored revision changes', async () => {
    const input = controller(); await input.owner.refresh(); await input.owner.save(written, 'written');
    const inventory = input.owner.getSnapshot().inventory;
    if (inventory?.code !== 'ready') throw new Error('Missing inventory');
    const selection = { projectId: 'project', projectRevision: inventory.projectRevision, records: [{ id: 'written', revision: 1 }], briefRevision: null };
    expect(await input.owner.includeReviewed(selection)).toBe(true);
    await input.owner.startFresh(); input.installContext.mockClear();
    await input.owner.save({ ...written, text: 'Keep natural skin' }, 'written');
    expect(await input.owner.includeReviewed(selection)).toBe(false);
    expect(input.installContext).not.toHaveBeenCalled();
    expect(input.owner.getSnapshot().failure).toBe('stale');
  });

  it('retires an installed selection when another tab deletes it, without any polling loop', async () => {
    const input = controller(); await input.owner.refresh(); await input.owner.save(written, 'written');
    await input.owner.setIncluded(input.owner.getSnapshot().dependencies.written!, true);
    const inventory = input.owner.getSnapshot().inventory;
    if (inventory?.code !== 'ready') throw new Error('Missing inventory');
    const observing = input.owner.observeContextChanges();
    try {
      // The other tab writes through the same real storage API this owner never called.
      expect(await deleteProjectContextRecordV1({ projectId: 'project', id: 'written',
        expectedProjectRevision: inventory.projectRevision, expectedRevision: 1 })).toMatchObject({ code: 'deleted' });
      await vi.waitFor(() => expect(input.invalidateContext).toHaveBeenCalledOnce());
      await vi.waitFor(() => expect(input.owner.getSnapshot()).toMatchObject({ includedManifest: null, selectedRecordIds: [], failure: 'stale' }));
      expect(input.invalidateContext).toHaveBeenCalledOnce();
    } finally { observing(); }
  });

  it('retires an installed selection when another tab forgets the whole project', async () => {
    const input = controller(); await input.owner.refresh(); await input.owner.save(written, 'written');
    await input.owner.setIncluded(input.owner.getSnapshot().dependencies.written!, true);
    const inventory = input.owner.getSnapshot().inventory;
    if (inventory?.code !== 'ready') throw new Error('Missing inventory');
    const observing = input.owner.observeContextChanges();
    try {
      expect(await forgetProjectContextV1({ projectId: 'project', expectedProjectRevision: inventory.projectRevision })).toMatchObject({ code: 'forgotten' });
      await vi.waitFor(() => expect(input.invalidateContext).toHaveBeenCalledOnce());
      await vi.waitFor(() => expect(input.owner.getSnapshot()).toMatchObject({ includedManifest: null, failure: 'stale' }));
    } finally { observing(); }
  });

  it('retires an installed selection when another tab saves new context in this project', async () => {
    const input = controller(); await input.owner.refresh(); await input.owner.save(written, 'written');
    await input.owner.setIncluded(input.owner.getSnapshot().dependencies.written!, true);
    const inventory = input.owner.getSnapshot().inventory;
    if (inventory?.code !== 'ready') throw new Error('Missing inventory');
    const observing = input.owner.observeContextChanges();
    try {
      expect(await saveProjectContextRecordV1({ projectId: 'project', assignmentId: null, id: 'from-another-tab',
        expectedProjectRevision: inventory.projectRevision, expectedRevision: null,
        payload: { ...written, text: 'Keep natural skin' } })).toMatchObject({ code: 'saved' });
      await vi.waitFor(() => expect(input.invalidateContext).toHaveBeenCalledOnce());
      await vi.waitFor(() => expect(input.owner.getSnapshot()).toMatchObject({ includedManifest: null, failure: 'stale' }));
    } finally { observing(); }
  });

  it('retires an installed selection when another tab saves a named direction in this project', async () => {
    const input = controller(); await input.owner.refresh(); await input.owner.save(written, 'written');
    await input.owner.setIncluded(input.owner.getSnapshot().dependencies.written!, true);
    const inventory = input.owner.getSnapshot().inventory;
    if (inventory?.code !== 'ready') throw new Error('Missing inventory');
    const observing = input.owner.observeContextChanges();
    try {
      expect(await saveProjectDirectionWithExampleV1({ projectId: 'project', assignmentId: 'assignment', id: 'direction-elsewhere',
        expectedProjectRevision: inventory.projectRevision, expectedRevision: null,
        payload: { version: 'project-context-payload-v1', kind: 'direction', scope: 'project', name: 'Soft amber', property: 'temperature',
          reference: { exampleId: example.id, previewDigest: example.previewDigest } } }, example, pngFixture())).toMatchObject({ code: 'saved' });
      await vi.waitFor(() => expect(input.invalidateContext).toHaveBeenCalledOnce());
      await vi.waitFor(() => expect(input.owner.getSnapshot()).toMatchObject({ includedManifest: null, failure: 'stale' }));
    } finally { observing(); }
  });

  it('ignores a hint about another project and keeps this project’s installed selection', async () => {
    await saveProject({ id: 'other', name: 'Other project', createdAt: 1, updatedAt: 1, documents: [] });
    const elsewhere = await loadProjectContextV1('other');
    if (elsewhere.code !== 'ready') throw new Error('Missing other inventory');
    expect(await saveProjectContextRecordV1({ projectId: 'other', assignmentId: null, id: 'elsewhere',
      expectedProjectRevision: elsewhere.projectRevision, expectedRevision: null, payload: written })).toMatchObject({ code: 'saved' });
    const input = controller(); await input.owner.refresh(); await input.owner.save(written, 'written');
    await input.owner.setIncluded(input.owner.getSnapshot().dependencies.written!, true);
    const unchanged = input.owner.getSnapshot();
    const installed = unchanged.includedManifest;
    expect(installed).not.toBeNull();
    let published = 0;
    const counting = input.owner.subscribe(() => { published += 1; });
    const observing = input.owner.observeContextChanges();
    try {
      const after = await loadProjectContextV1('other');
      if (after.code !== 'ready') throw new Error('Missing other inventory');
      expect(await deleteProjectContextRecordV1({ projectId: 'other', id: 'elsewhere',
        expectedProjectRevision: after.projectRevision, expectedRevision: 1 })).toMatchObject({ code: 'deleted' });
      // Long enough for a refresh of this project to complete against fake-indexeddb
      // had one been started; the point of the case is that none was.
      await new Promise(resolve => { setTimeout(resolve, 50); });
      expect(input.invalidateContext).not.toHaveBeenCalled();
      // Untouched, not merely still valid: an unrelated project's hint costs this
      // owner no storage read, so it publishes no new snapshot at all.
      expect(published).toBe(0);
      expect(input.owner.getSnapshot()).toBe(unchanged);
      expect(input.owner.getSnapshot().includedManifest).toBe(installed);
    } finally { observing(); counting(); }
  });

  it('stops observing when the owner releases the subscription', async () => {
    const input = controller(); await input.owner.refresh(); await input.owner.save(written, 'written');
    await input.owner.setIncluded(input.owner.getSnapshot().dependencies.written!, true);
    const inventory = input.owner.getSnapshot().inventory;
    if (inventory?.code !== 'ready') throw new Error('Missing inventory');
    input.owner.observeContextChanges()();
    expect(await deleteProjectContextRecordV1({ projectId: 'project', id: 'written',
      expectedProjectRevision: inventory.projectRevision, expectedRevision: 1 })).toMatchObject({ code: 'deleted' });
    await Promise.resolve(); await Promise.resolve();
    // A released owner is not told; the selection is retired by the next authoritative read.
    expect(input.invalidateContext).not.toHaveBeenCalled();
    expect(input.owner.getSnapshot().includedManifest).not.toBeNull();
    await input.owner.refresh();
    expect(input.invalidateContext).toHaveBeenCalledOnce();
  });

  it('revokes the synchronous host install if the owner deactivates before IDB completion', async () => {
    const input = controller(); await input.owner.refresh(); await input.owner.save(written, 'written');
    input.installContext.mockImplementation(() => { input.owner.deactivate(); return true; });
    expect(await input.owner.includeAll()).toBe(false);
    expect(input.invalidateContext).toHaveBeenCalledOnce();
    expect(input.owner.getSnapshot().includedManifest).toBeNull();
  });

  it('exposes saved look and photo set counts before and after Forget for honest copy', async () => {
    const input = controller(); await input.owner.refresh(); await input.owner.save(written, 'written');
    const digest = 'a'.repeat(64);
    await runCreativeExampleTransactionV1('readwrite', (_projects, _examples, _store, _continuity, _cStore, _methods, methodStore, _quota, _qStore, collections) => {
      methodStore.put({ id: JSON.stringify(['image-method', 'project', 'look-1', digest]), projectId: 'project' });
      methodStore.put({ id: JSON.stringify(['image-method-deleted', 'project', 'look-old', 'del-1']), deletedAt: 1, rows: [] });
      collections!.stores.headers.put({ id: JSON.stringify(['image-collection', 'project', 'set-1']), storageVersion: 1, data: { metadataReservedBytes: 0 } });
      collections!.stores.headers.put({ id: JSON.stringify(['image-collection', 'project', 'set-2']), storageVersion: 1, data: { metadataReservedBytes: 0 } });
    }, true);
    await input.owner.refresh();
    expect(input.owner.getSnapshot().forgetScope).toEqual({ looks: 1, deletedLooks: 1, photoSets: 2 });
    expect(CONTEXT_COPY.forgetAlsoDeletes(input.owner.getSnapshot().forgetScope))
      .toBe('It also deletes 1 saved look, 1 look in Recently deleted and 2 photo sets.');
    expect(await input.owner.forgetProjectContext()).toBe(true);
    const forgotten = input.owner.getSnapshot().forgotten;
    expect(forgotten).toEqual({ records: 1, unreadableRecords: 0, previews: 0, events: 0, looks: 1, deletedLooks: 1, photoSets: 2 });
    expect(CONTEXT_COPY.forgotten(forgotten!.records, forgotten!.previews, forgotten!))
      .toBe('Forgot 1 saved record, 0 preview images, 1 saved look, 1 look in Recently deleted and 2 photo sets in this project. Photos, saved versions and the project brief remain.');
    expect(input.owner.getSnapshot().forgetScope).toEqual({ looks: 0, deletedLooks: 0, photoSets: 0 });
  });

  it('exposes unreadable newer records without blocking readable Delete or project Forget', async () => {
    const input = controller(); await input.owner.refresh();
    await input.owner.save(written, 'v1');
    await input.owner.save({ ...written, text: 'Keep highlights clean' }, 'v2');
    await runCreativeExampleTransactionV1('readwrite', (_projects, _examples, _store, _continuity, store) => {
      store.put({
        id: JSON.stringify(['context', 'project', 'future-1']), kind: 'context-record', recordId: 'future-1',
        projectId: 'project', assignmentId: null, exampleId: null, revision: 1, createdAt: 1, updatedAt: 1,
        payload: { version: 'project-context-payload-v2', scope: 'project', kind: 'palette-guard' },
      });
    });
    await input.owner.refresh();
    expect(input.owner.getSnapshot().inventory).toMatchObject({ code: 'ready' });
    expect(input.owner.getSnapshot().unreadableRecordIds).toEqual(['future-1']);
    expect(CONTEXT_COPY.unreadableRecords(input.owner.getSnapshot().unreadableRecordIds)).toContain('1 saved item');
    expect(CONTEXT_COPY.unreadableRecords(input.owner.getSnapshot().unreadableRecordIds)).toContain('future-1');
    expect(await input.owner.delete(input.owner.getSnapshot().dependencies.v1!)).toBe(true);
    expect(input.owner.getSnapshot().unreadableRecordIds).toEqual(['future-1']);
    expect(await input.owner.forgetProjectContext()).toBe(true);
    expect(input.owner.getSnapshot().unreadableRecordIds).toEqual([]);
    expect(input.owner.getSnapshot().forgotten).toMatchObject({ records: 1, unreadableRecords: 1 });
  });
});
