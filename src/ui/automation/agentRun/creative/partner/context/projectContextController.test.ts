import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pngFixture } from '@/lib/referenceImages/testFixtures';
import { sha256Blob } from '@/lib/automation/core/digest';
import type { CreativeProjectExampleV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import type { ProjectContextPayloadV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { loadProjectStrict, saveProject } from '@/lib/library/libraryDb';
import { loadCreativeExamplesV1 } from '@/lib/library/creativeExampleDb';
import { deleteProjectContextRecordV1, loadProjectContextV1, withCurrentProjectContextV1 } from '@/lib/library/creativeContinuityDb';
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
    const [manifest, ticket] = reopened.installContext.mock.calls[0]!;
    expect(reopened.installContext.mock.calls[0]![4]).toMatchObject({ manifestDigest: manifest.manifestDigest,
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
    const [manifest, ticket] = input.installContext.mock.calls[0]!;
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
    input.owner.startFresh();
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
    input.owner.startFresh(); input.installContext.mockClear();
    await input.owner.save({ ...written, text: 'Keep natural skin' }, 'written');
    expect(await input.owner.includeReviewed(selection)).toBe(false);
    expect(input.installContext).not.toHaveBeenCalled();
    expect(input.owner.getSnapshot().failure).toBe('stale');
  });

  it('revokes the synchronous host install if the owner deactivates before IDB completion', async () => {
    const input = controller(); await input.owner.refresh(); await input.owner.save(written, 'written');
    input.installContext.mockImplementation(() => { input.owner.deactivate(); return true; });
    expect(await input.owner.includeAll()).toBe(false);
    expect(input.invalidateContext).toHaveBeenCalledOnce();
    expect(input.owner.getSnapshot().includedManifest).toBeNull();
  });
});
