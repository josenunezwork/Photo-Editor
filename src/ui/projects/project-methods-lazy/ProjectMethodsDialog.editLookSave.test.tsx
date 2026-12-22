// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_METHOD_LIMITS } from '@/lib/automation/generalImage/methodTypes';
import type { LibraryProject } from '@/lib/library/types';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { ProjectMethodsDialog } from './ProjectMethodsDialog';
import { savedLookOnlyRenamed } from '@/lib/automation/project/jobs/projectMethodKeep';
import { successorProjectMethod, type ProjectSampleTrial } from './projectMethodFlow';
import { HAND_BUILT_DEFAULTS, handBuiltMethodVersion } from './projectMethodHandBuilt';
import { PROJECT_METHOD_EDIT_COPY as EDIT_COPY } from './projectMethodEditCopy';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

// Edit Look save gate: after Edit Look, Save stays disabled until every sample is accepted and a
// non-blank name is entered. Saving persists exactly once with the edited name.
const mocks = vi.hoisted(() => ({ tryOnSamples: vi.fn(), readSaved: vi.fn(), readSource: vi.fn(), accept: vi.fn(), prove: vi.fn(), save: vi.fn(), deleteVersion: vi.fn(), readVersionUse: vi.fn(), readReferenced: vi.fn(),
  learnBrandMarks: vi.fn(), runSubmission: vi.fn(), submit: vi.fn(), connection: { phase: 'absent' } }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({ generalImageConnection: {
  get: () => mocks.connection, subscribe: () => () => undefined, discover: vi.fn(), connect: vi.fn(),
} }));
vi.mock('./projectMethodBrandMarks', async importOriginal => ({
  ...await importOriginal<typeof import('./projectMethodBrandMarks')>(),
  learnProjectBrandMarks: mocks.learnBrandMarks,
}));
vi.mock('./projectMethodFlow', async importOriginal => ({
  ...await importOriginal<typeof import('./projectMethodFlow')>(), readSavedProjectMethods: mocks.readSaved, tryProjectMethodOnSamples: mocks.tryOnSamples,
  acceptProjectSample: mocks.accept, proveProjectMethod: mocks.prove, saveProvenProjectMethod: mocks.save, deleteProjectMethodVersion: mocks.deleteVersion,
  projectMethodRunSubmission: mocks.runSubmission,
}));
vi.mock('@/ui/projects/look-versions/lookVersionUse', () => ({ readLookVersionUse: mocks.readVersionUse, readLookKeptPhotos: async () => null }));
vi.mock('@/lib/automation/project/jobs/projectMethodCoverage', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/project/jobs/projectMethodCoverage')>(),
  readReferencedProjectMethodDigests: mocks.readReferenced,
}));
vi.mock('@/lib/automation/project/jobs/projectMethodSourceReader', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/project/jobs/projectMethodSourceReader')>(),
  readProjectMethodSource: mocks.readSource,
}));
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({ useAutomationJobCoordinator: () => ({ submitProjectMethod: mocks.submit }) }));

const ids = ['a', 'b', 'c', 'd'];
const project = { id: 'catalogue', documents: ids.map(id => ({ id, title: `Photo ${id}`, width: 2, height: 2,
  source: { kind: 'snapshot', tileDocumentId: id } })) } as LibraryProject;

beforeEach(() => {
  mocks.readSaved.mockResolvedValue({ methods: [] });
  mocks.readSource.mockRejectedValue(new Error('Photo unavailable'));
  mocks.learnBrandMarks.mockResolvedValue(null);
  // Every sample passes its checks at once; acceptance is then the user's step under test.
  mocks.tryOnSamples.mockImplementation(async (_project, _version, _parameters, refIds: readonly string[], _read,
    onProgress: (done: number, trial: ProjectSampleTrial) => void) => refIds.map((refId, index) => {
    const trial = { refId, witness: { id: refId }, trial: {
      sample: { id: refId }, result: { status: 'checks-passed', receipt: { checks: [] }, candidate: {
        transform: { scale: 1, translateX: 0, translateY: 0 }, source: { width: 1, height: 1, rgba: new Uint8Array(4) },
        preview: { width: 1, height: 1, rgba: new Uint8Array(4) },
      } },
    } as never, reason: null } as unknown as ProjectSampleTrial;
    onProgress(index + 1, trial);
    return trial;
  }));
});
afterEach(() => { cleanup(); sessionStorage.clear(); vi.resetAllMocks(); vi.unstubAllGlobals(); });

const cards = () => [...document.querySelectorAll('[data-project-method-sample]')].map(node => node.getAttribute('data-project-method-sample'));

async function savedLook() {
  const settings = { ...HAND_BUILT_DEFAULTS, name: 'Saved look', request: 'Saved look' };
  const version = await handBuiltMethodVersion(settings);
  const proof = { trials: ids.slice(0, 3).map(id => ({ sample: { id } })) };
  const method = { methodId: version.methodId, name: settings.name, versions: [{ version, proof, stale: false }] };
  mocks.readSaved.mockResolvedValue({ methods: [method] });
  // A renamed save is re-proved under the typed name, as the real prover does.
  mocks.prove.mockImplementation(async (version, parameters, _trials, name?: string) => ({ context: { parameters,
    version: name ? { ...version, definition: { ...version.definition, name } } : version } as never, proof }));
  mocks.accept.mockResolvedValue(true);
  mocks.save.mockResolvedValue('saved');
  return { version, method };
}

async function openEditLook(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: COPY.reviewMore }));
  await user.click(await screen.findByRole('menuitem', { name: EDIT_COPY.editLook }));
}

async function editLookToProof(user: ReturnType<typeof userEvent.setup>) {
  await openEditLook(user);
  await user.click(await screen.findByRole('button', { name: COPY.tryOnSamples }));
  await waitFor(() => expect(cards()).toHaveLength(3));
  return screen.getByRole('button', { name: COPY.saveVersion }) as HTMLButtonElement;
}

it('keeps Save Version disabled after Edit Look until every sample is accepted', async () => {
  await savedLook();
  const user = userEvent.setup();
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={[]} /></TooltipProvider>);
  const save = await editLookToProof(user);
  // Samples have run but none is accepted yet, so the unchanged look cannot be saved.
  expect(save.disabled).toBe(true);
  expect(screen.getByText(COPY.saveAcceptNeeded)).toBeTruthy();
  expect(mocks.save).not.toHaveBeenCalled();
});

it('enables Save Version once all samples are accepted, and disables it again for a blank name', async () => {
  await savedLook();
  const user = userEvent.setup();
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={[]} /></TooltipProvider>);
  const save = await editLookToProof(user);
  await user.click(screen.getByRole('button', { name: COPY.acceptRemaining }));
  await waitFor(() => expect(save.disabled).toBe(false));

  const name = screen.getByRole('textbox', { name: COPY.nameLabel }) as HTMLInputElement;
  fireEvent.change(name, { target: { value: '   ' } });
  expect(save.disabled).toBe(true);
  expect(screen.getByText(COPY.saveNameNeeded)).toBeTruthy();

  fireEvent.change(name, { target: { value: 'Edited look' } });
  await waitFor(() => expect(save.disabled).toBe(false));
  expect(mocks.save).not.toHaveBeenCalled();
});

it('saves the edited look exactly once with the edited name', async () => {
  await savedLook();
  const user = userEvent.setup();
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={[]} /></TooltipProvider>);
  const save = await editLookToProof(user);
  await user.click(screen.getByRole('button', { name: COPY.acceptRemaining }));
  await waitFor(() => expect(save.disabled).toBe(false));
  fireEvent.change(screen.getByRole('textbox', { name: COPY.nameLabel }), { target: { value: 'Edited look' } });
  await waitFor(() => expect(save.disabled).toBe(false));

  fireEvent.click(save);
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
  // Saving an edited Look passes its base options too, so check the leading arguments rather than the full arity.
  const [projectId, context] = mocks.save.mock.calls[0]!;
  expect(projectId).toBe(project.id);
  expect(context).toMatchObject({ version: { definition: { name: 'Edited look' } } });
});

it('renames an on-device Look directly to sample trial (skipping Settings) and keeps rename-only equivalence', async () => {
  const { version } = await savedLook();
  const user = userEvent.setup();
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={[]} /></TooltipProvider>);
  await screen.findByText(version.definition.name);
  await user.click(screen.getByRole('button', { name: COPY.reviewMore }));
  await user.click(await screen.findByRole('menuitem', { name: COPY.rename }));
  const input = screen.getByLabelText(COPY.renameTo);
  // The form opens right under the name and status lines, not at the foot of the row below the steps.
  const row = input.closest<HTMLElement>('[data-project-method-saved]')!;
  expect(row.children[1]?.contains(input)).toBe(true);
  expect(within(row.children[1] as HTMLElement).getByText(COPY.renameHelp)).toBeTruthy();
  fireEvent.change(input, { target: { value: 'Renamed studio' } });
  await user.click(screen.getByRole('button', { name: COPY.renameContinue }));

  await waitFor(() => expect(cards()).toHaveLength(3));
  expect(document.querySelector('[data-project-methods-view]')?.getAttribute('data-project-methods-view')).toBe('proof');
  expect(mocks.tryOnSamples).toHaveBeenCalledTimes(1);
  const [, renamedVersion] = mocks.tryOnSamples.mock.calls[0]!;
  expect(renamedVersion).toMatchObject({
    version: 2,
    definition: { name: 'Renamed studio', artifact: { recipe: { name: 'Renamed studio' } } },
  });
  expect(await savedLookOnlyRenamed(version, renamedVersion)).toBe(true);
});

it('opens Rename with the name selected, takes Enter, and lets Esc or Cancel leave the field without closing the dialog', async () => {
  await savedLook();
  const user = userEvent.setup();
  const onClose = vi.fn();
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={onClose} project={project} selectedIds={[]} /></TooltipProvider>);
  const more = await screen.findByRole('button', { name: COPY.reviewMore });
  const openRename = async () => {
    await user.click(more);
    await user.click(await screen.findByRole('menuitem', { name: COPY.rename }));
    return screen.getByLabelText(COPY.renameTo) as HTMLInputElement;
  };
  const field = await openRename();
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  expect(document.activeElement).toBe(field);
  expect(field.value.slice(field.selectionStart!, field.selectionEnd!)).toBe(field.value);
  await user.keyboard('{Escape}');
  expect(screen.queryByLabelText(COPY.renameTo)).toBeNull();
  expect(onClose).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(more);

  await openRename();
  await user.click(screen.getByRole('button', { name: COPY.cancel }));
  expect(screen.queryByLabelText(COPY.renameTo)).toBeNull();
  expect(document.activeElement).toBe(more);

  await openRename();
  // The unchanged name is not a rename, so Enter does nothing until it is edited.
  await user.keyboard('{Enter}');
  expect(mocks.tryOnSamples).not.toHaveBeenCalled();
  await user.keyboard('Typed name{Enter}');
  await waitFor(() => expect(mocks.tryOnSamples).toHaveBeenCalledTimes(1));
  expect(mocks.tryOnSamples.mock.calls[0]![1]).toMatchObject({ definition: { name: 'Typed name' } });
});

it('renames an engine Look directly to sample trial and updates both definition and recipe names', async () => {
  const settings = { ...HAND_BUILT_DEFAULTS, name: 'Engine look', request: 'Engine look' };
  const base = await handBuiltMethodVersion(settings);
  const engineVersion = { ...base, provenance: { ...base.provenance, model: 'gpt-5-mini' } };
  const proof = { trials: ids.slice(0, 3).map(id => ({ sample: { id } })), parameters: {} };
  const method = { methodId: engineVersion.methodId, name: engineVersion.definition.name, versions: [{ version: engineVersion, proof, stale: false }] };
  mocks.readSaved.mockResolvedValue({ methods: [method] });

  const user = userEvent.setup();
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={[]} /></TooltipProvider>);
  await screen.findByText(method.name);
  await user.click(screen.getByRole('button', { name: COPY.reviewMore }));
  await user.click(await screen.findByRole('menuitem', { name: COPY.rename }));
  fireEvent.change(screen.getByLabelText(COPY.renameTo), { target: { value: 'Engine look v2' } });
  await user.click(screen.getByRole('button', { name: COPY.renameContinue }));

  await waitFor(() => expect(cards()).toHaveLength(3));
  expect(mocks.tryOnSamples).toHaveBeenCalledTimes(1);
  const [, renamedVersion] = mocks.tryOnSamples.mock.calls[0]!;
  expect(renamedVersion).toMatchObject({
    version: 2,
    provenance: { model: 'gpt-5-mini' },
    definition: { name: 'Engine look v2', artifact: { recipe: { name: 'Engine look v2' } } },
  });
  expect(await savedLookOnlyRenamed(engineVersion, renamedVersion)).toBe(true);
});

it('says what a file save did above the saved looks, where a long list cannot push it out of sight', async () => {
  await savedLook();
  const user = userEvent.setup();
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={[]} /></TooltipProvider>);
  await user.click(await screen.findByRole('button', { name: COPY.reviewMore }));
  await user.click(await screen.findByRole('menuitem', { name: COPY.saveLookFile }));
  const message = await waitFor(() => {
    const found = document.querySelector('[data-project-methods-message]');
    expect(found).not.toBeNull();
    return found!;
  });
  const list = screen.getByRole('heading', { name: COPY.savedTitle });
  expect(message.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('routes Look rename to Samples when fewer than 3 original sample photos remain', async () => {
  const settings = { ...HAND_BUILT_DEFAULTS, name: 'Saved look', request: 'Saved look' };
  const version = await handBuiltMethodVersion(settings);
  const proof = { trials: ['gone-1', 'gone-2', 'a'].map(id => ({ sample: { id } })), parameters: {} };
  const method = { methodId: version.methodId, name: settings.name, versions: [{ version, proof, stale: false }] };
  mocks.readSaved.mockResolvedValue({ methods: [method] });

  const user = userEvent.setup();
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={[]} /></TooltipProvider>);
  await screen.findByText(method.name);
  await user.click(screen.getByRole('button', { name: COPY.reviewMore }));
  await user.click(await screen.findByRole('menuitem', { name: COPY.rename }));
  fireEvent.change(screen.getByLabelText(COPY.renameTo), { target: { value: 'Renamed look' } });
  await user.click(screen.getByRole('button', { name: COPY.renameContinue }));

  await screen.findByText(COPY.chooseSamplesToRename);
  expect(document.querySelector('[data-project-methods-view]')?.getAttribute('data-project-methods-view')).toBe('samples');
  expect(mocks.tryOnSamples).not.toHaveBeenCalled();
});

it('warns about the 12-version limit before trials and lets the person free a slot inline on Proof without losing accepted samples', async () => {
  const settings = { ...HAND_BUILT_DEFAULTS, name: 'Full look', request: 'Full look' };
  const proof = { trials: ids.slice(0, 3).map(id => ({ sample: { id } })), parameters: {} };
  const firstVersion = await handBuiltMethodVersion({ ...settings, margin: 0.05 });
  const builtVersions = [firstVersion];
  for (let index = 1; index < GENERAL_IMAGE_METHOD_LIMITS.projectVersions; index++) {
    const candidate = await handBuiltMethodVersion({ ...settings, margin: 0.05 + index * 0.005 });
    const next = await successorProjectMethod(builtVersions.at(-1)!, builtVersions, candidate);
    if (!next) throw new Error(`Failed to build version ${index + 1}`);
    builtVersions.push(next);
  }
  const versions = builtVersions.map(version => ({ version, proof, stale: false }));
  let currentVersions = [...versions];
  const makeMethod = () => ({ methodId: firstVersion.methodId, name: settings.name, versions: currentVersions });
  mocks.readSaved.mockImplementation(async () => ({ methods: [makeMethod()] }));
  mocks.prove.mockImplementation(async (version, parameters, _trials, name?: string) => ({
    context: { parameters, version: name ? { ...version, definition: { ...version.definition, name } } : version } as never,
    proof,
  }));
  mocks.accept.mockResolvedValue(true);
  mocks.save.mockResolvedValueOnce('quota').mockResolvedValueOnce('saved');
  mocks.readVersionUse.mockResolvedValue(new Map());
  // Every stored version is still used by a past run, so saving cannot make room on its own.
  mocks.readReferenced.mockResolvedValue(versions.map(entry => entry.version.contentDigest));
  mocks.deleteVersion.mockImplementation(async (_projectId, target) => {
    currentVersions = currentVersions.filter(entry => entry.version.contentDigest !== target.contentDigest);
    return true;
  });

  const user = userEvent.setup();
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={[]} /></TooltipProvider>);
  await openEditLook(user);

  // Before trials start, Settings warns that all 12 version slots are occupied.
  const preWarning = await screen.findByText(COPY.versionSlotWarning(GENERAL_IMAGE_METHOD_LIMITS.projectVersions));
  expect(preWarning).toBeTruthy();

  // Change a setting so successorProjectMethod produces a distinct v13 candidate, then run trials.
  await user.click(screen.getByRole('radio', { name: COPY.lightGrey }));
  await user.click(screen.getByRole('button', { name: COPY.tryOnSamples }));
  await waitFor(() => expect(cards()).toHaveLength(3));
  await user.click(screen.getByRole('button', { name: COPY.acceptRemaining }));
  const saveButton = screen.getByRole('button', { name: COPY.saveVersion }) as HTMLButtonElement;
  await waitFor(() => expect(saveButton.disabled).toBe(false));

  // Hitting quota keeps the person on Proof with accepted samples intact and offers inline Show Versions.
  await user.click(saveButton);
  await screen.findByText(COPY.saveQuota);
  const manageBtn = await screen.findByRole('button', { name: COPY.manageVersions });
  await user.click(manageBtn);

  // Only the 11 older versions are deletable here; Version 12 (the parent of Version 13) is protected.
  const deleteButtons = screen.getAllByRole('button', { name: COPY.deleteVersion });
  expect(deleteButtons).toHaveLength(11);
  expect(screen.queryByText(new RegExp(`Version 12\\b`))).toBeNull();

  // Delete Version 1 via the existing confirmation alertdialog.
  await user.click(deleteButtons[0]!);
  const confirmDialog = await screen.findByRole('alertdialog');
  const confirmDeleteBtn = within(confirmDialog).getByRole('button', { name: COPY.deleteAction }) as HTMLButtonElement;
  await waitFor(() => expect(confirmDeleteBtn.disabled).toBe(false));
  await user.click(confirmDeleteBtn);

  await waitFor(() => expect(mocks.deleteVersion).toHaveBeenCalledWith(project.id, versions[0]!.version));
  // Quota notice clears and all 3 accepted samples remain intact without re-running trials.
  await waitFor(() => expect(screen.queryByText(COPY.saveQuota)).toBeNull());
  expect(screen.getByText(COPY.acceptedCount(3, 3))).toBeTruthy();

  // Save New Version now succeeds immediately without re-running sample trials.
  await user.click(screen.getByRole('button', { name: COPY.saveVersion }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
  expect(mocks.tryOnSamples).toHaveBeenCalledTimes(1);
});

it('does not warn about the version limit when saving can make room by dropping an unused older version', async () => {
  const settings = { ...HAND_BUILT_DEFAULTS, name: 'Full look', request: 'Full look' };
  const proof = { trials: ids.slice(0, 3).map(id => ({ sample: { id } })), parameters: {} };
  const builtVersions = [await handBuiltMethodVersion({ ...settings, margin: 0.05 })];
  for (let index = 1; index < GENERAL_IMAGE_METHOD_LIMITS.projectVersions; index++) {
    const next = await successorProjectMethod(builtVersions.at(-1)!, builtVersions,
      await handBuiltMethodVersion({ ...settings, margin: 0.05 + index * 0.005 }));
    if (!next) throw new Error(`Failed to build version ${index + 1}`);
    builtVersions.push(next);
  }
  const versions = builtVersions.map(version => ({ version, proof, stale: false }));
  mocks.readSaved.mockImplementation(async () => ({ methods: [{ methodId: builtVersions[0]!.methodId, name: settings.name, versions }] }));
  // Version 1 is no longer used by any run, so the save drops it and the new version fits.
  mocks.readReferenced.mockResolvedValue(versions.slice(1).map(entry => entry.version.contentDigest));

  const user = userEvent.setup();
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={[]} /></TooltipProvider>);
  await openEditLook(user);
  await screen.findByRole('button', { name: COPY.tryOnSamples });
  await waitFor(() => expect(mocks.readReferenced).toHaveBeenCalledWith(project.id, builtVersions[0]!.methodId, expect.anything()));
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(screen.queryByText(COPY.versionSlotWarning(GENERAL_IMAGE_METHOD_LIMITS.projectVersions))).toBeNull();
});
