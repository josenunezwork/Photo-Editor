// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { act, cleanup, configure, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sampleTestProof, sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { DELETE_LOOK_COPY, DELETED_LOOKS_COPY, LOOK_VERSION_FACTS, lookVersionDeleteText } from '@/ui/projects/look-versions/lookVersionCopy';
import type { LookVersionUse } from '@/ui/projects/look-versions/lookVersionUse';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { DANGER_GHOST } from '@/ui/projects/projectButtonStyles';
import { ProjectMethodsDialog } from './ProjectMethodsDialog';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

const ports = vi.hoisted(() => ({ saved: vi.fn(), coverage: vi.fn(), remove: vi.fn(), use: vi.fn(), removeLook: vi.fn(), deletedLooks: vi.fn(), restore: vi.fn() }));
vi.mock('./projectMethodFlow', async importOriginal => ({
  ...await importOriginal<typeof import('./projectMethodFlow')>(),
  readSavedProjectMethods: ports.saved,
  deleteProjectMethodVersion: ports.remove,
}));
vi.mock('@/ui/projects/useProjectMethodCoverage', () => ({ useProjectMethodCoverage: ports.coverage }));
vi.mock('@/ui/projects/look-versions/lookVersionUse', () => ({ readLookVersionUse: ports.use, readLookKeptPhotos: async () => null }));
vi.mock('@/ui/projects/look-versions/wholeLookUse', () => ({ readWholeLookUse: async () => ({ kept: 0, drafts: 0, running: false }) }));
vi.mock('@/ui/projects/look-versions/lookTrash', () => ({ MAX_DELETED_LOOKS: 20, deleteSavedLook: ports.removeLook, deleteLookPermanently: vi.fn(),
  readDeletedLooks: ports.deletedLooks, restoreDeletedLook: ports.restore }));
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({ useAutomationJobCoordinator: () => ({ submitProjectMethod: vi.fn() }) }));

// Each wait is for a render or a focus move that is quick alone, but the default 1 s leaves little room beside a full
// gate, where one of these tests takes several seconds. A wait still ends as soon as its condition holds.
configure({ asyncUtilTimeout: 10_000 });

beforeEach(() => { vi.stubGlobal('crypto', webcrypto); ports.deletedLooks.mockResolvedValue([]); });
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.unstubAllGlobals(); useAutomationJobsStore.setState({ jobs: [] }); });

async function openDelete(use: Promise<ReadonlyMap<string, LookVersionUse> | null>, newerOtherContent = false) {
  const version = await sampleTestVersion();
  const { proof, sources } = await sampleTestProof(version, 5);
  const project: LibraryProject = { id: 'shop', name: 'Shop', createdAt: 1, updatedAt: 1, documents: sources.map(source => ({
    id: source.identity, title: source.identity, width: source.width, height: source.height, layerCount: 1,
    thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: source.identity },
  })) };
  // With `newerOtherContent`, a later saved version of other content follows the one deleted.
  const newer = { ...version, version: version.version + 1, contentDigest: `${version.contentDigest.slice(0, -1)}${version.contentDigest.endsWith('0') ? '1' : '0'}` };
  // Without it, an earlier version stays behind: deleting a look's only version deletes the look instead.
  const earlier = { ...newer, version: 0 };
  const method = { methodId: version.methodId, name: version.definition.name,
    versions: newerOtherContent ? [{ version, proof, stale: false }, { version: newer, proof, stale: false }]
      : [{ version: earlier, proof, stale: false }, { version, proof, stale: false }] };
  ports.saved.mockResolvedValue({ methods: [method] });
  ports.coverage.mockReturnValue(new Map());
  ports.remove.mockResolvedValue(undefined);
  ports.use.mockReturnValue(use);
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={[]} /></TooltipProvider>);
  const user = userEvent.setup();
  await screen.findByText(method.name);
  await user.click(screen.getByRole('button', { name: COPY.reviewMore }));
  await user.click(await screen.findByRole('menuitem', { name: COPY.manageVersions }));
  await user.click((await screen.findAllByRole('button', { name: COPY.deleteVersion })).at(newerOtherContent ? -1 : 0)!);
  const dialog = await screen.findByRole('alertdialog');
  return { user, version, project, dialog, confirm: within(dialog).getByRole('button', { name: COPY.deleteAction }) };
}

it('says what was made with the version before Delete is offered, and deletes on the press', async () => {
  let answer: (value: ReadonlyMap<string, LookVersionUse>) => void = () => {};
  const { user, version, project, dialog, confirm } = await openDelete(new Promise(resolve => { answer = resolve; }));
  expect(ports.use).toHaveBeenCalledWith(project.id, version.methodId);
  // Not offered until the read answers, and the wait says why.
  expect(dialog.textContent).toContain(COPY.deleteChecking);
  expect((confirm as HTMLButtonElement).disabled).toBe(true);
  const use = { kept: 2, drafts: 1, running: false };
  answer(new Map([[version.contentDigest, use]]));
  const expected = lookVersionDeleteText(version.definition.name, version.version, use, LOOK_VERSION_FACTS, true);
  await waitFor(() => expect(dialog.textContent).toContain(expected.text));
  expect(dialog.textContent).toContain('can still be kept');
  expect((confirm as HTMLButtonElement).disabled).toBe(false);
  await user.click(confirm);
  await waitFor(() => expect(ports.remove).toHaveBeenCalledWith(project.id, version));
});

it('moves focus to the look\'s More after a version is deleted, and back to its Delete… after Cancel', async () => {
  const { user, dialog, confirm } = await openDelete(Promise.resolve(new Map()), true);
  await user.click(within(dialog).getByRole('button', { name: COPY.cancel }));
  await waitFor(() => expect(document.activeElement).toBe(screen.getAllByRole('button', { name: COPY.deleteVersion }).at(-1)));
  await user.click(document.activeElement as HTMLElement);
  await user.click(await waitFor(() => {
    const button = screen.getByRole('button', { name: COPY.deleteAction }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    return button;
  }));
  expect(confirm.isConnected).toBe(false);
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: COPY.reviewMore })));
});

it('refuses Delete while a run uses the version', async () => {
  const version = await sampleTestVersion();
  const { user, dialog, confirm } = await openDelete(Promise.resolve(new Map([[version.contentDigest, { kept: 0, drafts: 0, running: true }]])));
  const expected = lookVersionDeleteText(version.definition.name, version.version, { kept: 0, drafts: 0, running: true }, LOOK_VERSION_FACTS, true);
  expect(expected.blocked).toBe(true);
  await waitFor(() => expect(dialog.textContent).toContain(expected.text));
  expect((confirm as HTMLButtonElement).disabled).toBe(true);
  await user.click(confirm);
  expect(ports.remove).not.toHaveBeenCalled();
});

it('still offers Delete, and says so, when the runs could not be read', async () => {
  const version = await sampleTestVersion();
  const { dialog, confirm } = await openDelete(Promise.resolve(null));
  await waitFor(() => expect(dialog.textContent).toContain(lookVersionDeleteText(version.definition.name, version.version, null, LOOK_VERSION_FACTS, true).text));
  expect((confirm as HTMLButtonElement).disabled).toBe(false);
});

it('says nothing about keeping the drafts when a newer saved version of other content exists', async () => {
  const version = await sampleTestVersion();
  const use = { kept: 0, drafts: 3, running: false };
  const { dialog } = await openDelete(Promise.resolve(new Map([[version.contentDigest, use]])), true);
  await waitFor(() => expect(dialog.textContent).toContain(lookVersionDeleteText(version.definition.name, version.version, use, LOOK_VERSION_FACTS, false).text));
  expect(dialog.textContent).not.toContain('can still be kept');
});

it('keeps saying drafts can still be kept when the only newer saved version is a rename-only successor', async () => {
  const version = await sampleTestVersion();
  if (version.definition.schema !== 'general-image-method-v6') throw new Error('Expected v6');
  const { editMethodVersion } = await import('@/lib/automation/generalImage/methodVersionModel');
  const renamedDef = {
    ...version.definition,
    name: 'Renamed studio look',
    artifact: { ...version.definition.artifact, recipe: { ...version.definition.artifact.recipe, name: 'Renamed studio look' } },
  };
  const renamed = (await editMethodVersion(version, [version], { definition: renamedDef }))!;
  const { proof, sources } = await sampleTestProof(version, 5);
  const project: LibraryProject = { id: 'shop', name: 'Shop', createdAt: 1, updatedAt: 1, documents: sources.map(source => ({
    id: source.identity, title: source.identity, width: source.width, height: source.height, layerCount: 1,
    thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: source.identity },
  })) };
  const method = {
    methodId: version.methodId,
    name: renamed.definition.name,
    versions: [{ version, proof, stale: false }, { version: renamed, proof, stale: false }],
  };
  const use = { kept: 0, drafts: 3, running: false };
  ports.saved.mockResolvedValue({ methods: [method] });
  ports.coverage.mockReturnValue(new Map());
  ports.remove.mockResolvedValue(undefined);
  ports.use.mockReturnValue(Promise.resolve(new Map([[version.contentDigest, use]])));
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={[]} /></TooltipProvider>);
  const user = userEvent.setup();
  await screen.findByText(method.name);
  await user.click(screen.getByRole('button', { name: COPY.reviewMore }));
  await user.click(await screen.findByRole('menuitem', { name: COPY.manageVersions }));
  await user.click((await screen.findAllByRole('button', { name: COPY.deleteVersion })).at(-1)!);
  const dialog = await screen.findByRole('alertdialog');
  await waitFor(() => expect(dialog.textContent).toContain(lookVersionDeleteText(version.definition.name, version.version, use, LOOK_VERSION_FACTS, true).text));
  expect(dialog.textContent).toContain('can still be kept');
});

it('reads the runs again at the press and refuses Delete when a run started while the confirmation was open', async () => {
  const version = await sampleTestVersion();
  const { user, dialog, confirm } = await openDelete(Promise.resolve(new Map([[version.contentDigest, { kept: 0, drafts: 0, running: false }]])));
  await waitFor(() => expect((confirm as HTMLButtonElement).disabled).toBe(false));
  ports.use.mockReturnValue(Promise.resolve(new Map([[version.contentDigest, { kept: 0, drafts: 0, running: true }]])));
  await user.click(confirm);
  const blocked = lookVersionDeleteText(version.definition.name, version.version, { kept: 0, drafts: 0, running: true }, LOOK_VERSION_FACTS, true);
  await waitFor(() => expect(dialog.textContent).toContain(blocked.text));
  expect(ports.remove).not.toHaveBeenCalled();
});

it('shows no What It Has Learned list under the saved looks (the Remembered list on the page replaced it)', async () => {
  await openDelete(Promise.resolve(null));
  // The old list loaded lazily: give a lazy import time to land before looking for it.
  for (let tick = 0; tick < 20; tick++) await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
  expect(document.querySelector('[data-project-context-learned]')).toBeNull();
  expect(screen.queryByText('What It Has Learned')).toBeNull();
});

it('names the open list Versions, offers Hide Versions for it, marks the newest Current and names each older Apply by its version', async () => {
  const { user, version } = await openDelete(Promise.resolve(new Map()), true);
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  const list = document.querySelector('[data-project-method-versions-list]')!;
  expect(list.firstElementChild?.textContent).toBe(COPY.versions);
  expect(list.firstElementChild?.className).toContain('text-[11px]');
  const [newest, older] = Array.from(list.querySelectorAll('li'));
  // Same name as the look: the line starts at the version number.
  expect(older!.firstElementChild?.textContent).toBe(`${COPY.version(version.version)} · ${COPY.provenOn(5)}`);
  expect(within(older!).getByRole('button', { name: COPY.applyVersion(version.version) })).toBeTruthy();
  expect(within(newest!).getByText(COPY.currentVersion).className).toContain('text-secondary');
  expect(within(newest!).queryByRole('button', { name: /^Apply/ })).toBeNull();
  expect(within(list as HTMLElement).queryByRole('button', { name: COPY.apply })).toBeNull();
  for (const remove of within(list as HTMLElement).getAllByRole('button', { name: COPY.deleteVersion })) {
    expect(remove.className).toBe(DANGER_GHOST);
  }
  expect(COPY.manageVersions).toBe('Show Versions');
  expect(COPY.deleteVersion).toBe('Delete…');
  expect(COPY.deleteTitle).toBe('Delete Version');
  expect(COPY.deleteAction).toBe('Delete Version');
  await user.click(screen.getByRole('button', { name: COPY.reviewMore }));
  expect(await screen.findByRole('menuitem', { name: COPY.manageVersionsHide })).toBeTruthy();
  expect(screen.queryByRole('menuitem', { name: COPY.manageVersions })).toBeNull();
});

it('offers Delete… last in the look\'s More menu, asks about the whole look, and Cancel returns to More', async () => {
  const { user } = await openDelete(Promise.resolve(new Map()), true);
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  await user.click(screen.getByRole('button', { name: COPY.reviewMore }));
  const rows = await screen.findAllByRole('menuitem');
  expect(rows.at(-1)!.textContent).toBe(DELETE_LOOK_COPY.launch);
  await user.click(rows.at(-1)!);
  const dialog = await screen.findByRole('alertdialog', { name: DELETE_LOOK_COPY.title });
  await waitFor(() => expect(dialog.textContent).toContain('and all 2 of its versions to Recently deleted? No photo in this project was made with it. You can restore it until you delete it permanently.'));
  await user.click(within(dialog).getByRole('button', { name: DELETE_LOOK_COPY.cancel }));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: COPY.reviewMore })));
  expect(ports.remove).not.toHaveBeenCalled();
});

it('after a look is deleted, moves focus to the list and not to the row that is about to go', async () => {
  const { user, project } = await openDelete(Promise.resolve(new Map()), true);
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  await user.click(screen.getByRole('button', { name: COPY.reviewMore }));
  await user.click((await screen.findAllByRole('menuitem')).at(-1)!);
  // The list is still being read again when the question closes, so the row is still there.
  ports.saved.mockReturnValue(new Promise(() => {}));
  ports.removeLook.mockResolvedValue({ status: 'deleted', deletionId: 'deletion' });
  const dialog = await screen.findByRole('alertdialog', { name: DELETE_LOOK_COPY.title });
  await waitFor(() => expect(dialog.textContent).toContain('You can restore it'));
  await user.click(within(dialog).getByRole('button', { name: DELETE_LOOK_COPY.action }));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  expect(ports.removeLook).toHaveBeenCalledWith(project.id, expect.any(Array));
  await waitFor(() => expect(document.activeElement?.id).toBe('project-methods-saved'));
});

async function deleteOnlyLook() {
  const version = await sampleTestVersion();
  const { proof } = await sampleTestProof(version, 5);
  const method = { methodId: version.methodId, name: 'Studio', versions: [{ version, proof, stale: false }] };
  const deleted = { deletionId: 'deletion', methodId: version.methodId, name: 'Studio', versions: 1, deletedAt: Date.now() };
  ports.saved.mockResolvedValue({ methods: [method] });
  ports.coverage.mockReturnValue(new Map());
  ports.use.mockResolvedValue(new Map());
  const project: LibraryProject = { id: 'shop', name: 'Shop', createdAt: 1, updatedAt: 1, documents: [] };
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={[]} /></TooltipProvider>);
  const user = userEvent.setup();
  await screen.findByText('Studio');
  await user.click(screen.getByRole('button', { name: COPY.reviewMore }));
  await user.click(await screen.findByRole('menuitem', { name: COPY.manageVersions }));
  await user.click(await screen.findByRole('button', { name: COPY.deleteVersion }));
  // The look's only version is the look, so the question is the look's.
  const dialog = await screen.findByRole('alertdialog', { name: DELETE_LOOK_COPY.title });
  await waitFor(() => expect(dialog.textContent).toContain('Move “Studio” to Recently deleted?'));
  ports.removeLook.mockResolvedValue({ status: 'deleted', deletionId: 'deletion' });
  ports.saved.mockResolvedValue({ methods: [] });
  ports.deletedLooks.mockResolvedValue([deleted]);
  await user.click(within(dialog).getByRole('button', { name: DELETE_LOOK_COPY.action }));
  return { user, method };
}

it('stays on the list after the last look is deleted, and Undo brings it back with focus on its More', async () => {
  const { user, method } = await deleteOnlyLook();
  expect(await screen.findByText(DELETED_LOOKS_COPY.moved('Studio'))).toBeTruthy();
  expect(await screen.findByText(COPY.noSaved)).toBeTruthy();
  expect(ports.remove).not.toHaveBeenCalled();
  ports.restore.mockResolvedValue('restored');
  ports.saved.mockResolvedValue({ methods: [method] });
  ports.deletedLooks.mockResolvedValue([]);
  await user.click(screen.getByRole('button', { name: DELETED_LOOKS_COPY.undo }));
  expect(await screen.findByText(DELETED_LOOKS_COPY.restored('Studio'))).toBeTruthy();
  expect(ports.restore).toHaveBeenCalledExactlyOnceWith('shop', expect.objectContaining({ deletionId: 'deletion', methodId: method.methodId }));
  expect(screen.queryByText(DELETED_LOOKS_COPY.moved('Studio'))).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: COPY.reviewMore })));
});

it('opens on the list, not on samples, when every look is in Recently deleted', async () => {
  ports.saved.mockResolvedValue({ methods: [] });
  ports.coverage.mockReturnValue(new Map());
  ports.deletedLooks.mockResolvedValue([{ deletionId: 'deletion', methodId: 'studio', name: 'Studio', versions: 2, deletedAt: Date.now() }]);
  const project: LibraryProject = { id: 'shop', name: 'Shop', createdAt: 1, updatedAt: 1, documents: [] };
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={[]} /></TooltipProvider>);
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: DELETED_LOOKS_COPY.toggle(1) }));
  expect(screen.getByText('2 versions · Deleted just now')).toBeTruthy();
  expect(screen.getByRole('button', { name: DELETED_LOOKS_COPY.restore })).toBeTruthy();
});
