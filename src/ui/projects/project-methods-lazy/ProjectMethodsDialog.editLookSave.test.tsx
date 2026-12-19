// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { ProjectMethodsDialog } from './ProjectMethodsDialog';
import { savedLookOnlyRenamed } from '@/lib/automation/project/jobs/projectMethodKeep';
import { successorProjectMethod, type ProjectSampleTrial } from './projectMethodFlow';
import { HAND_BUILT_DEFAULTS, handBuiltMethodVersion, handBuiltSettingsOf } from './projectMethodHandBuilt';
import { projectMethodSettingsSummary } from './ProjectMethodRequest';
import { PROJECT_METHOD_EDIT_COPY as EDIT_COPY } from './projectMethodEditCopy';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

// Edit Look save gate: after Edit Look, Save stays disabled until every sample is accepted and a
// non-blank name is entered. Saving persists exactly once with the edited name.
const mocks = vi.hoisted(() => ({ tryOnSamples: vi.fn(), readSaved: vi.fn(), readSource: vi.fn(), accept: vi.fn(), prove: vi.fn(), save: vi.fn(),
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
  acceptProjectSample: mocks.accept, proveProjectMethod: mocks.prove, saveProvenProjectMethod: mocks.save,
  projectMethodRunSubmission: mocks.runSubmission,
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

async function editLookToProof(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: EDIT_COPY.editLook }));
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

it('offers Use This Version for an older version with different settings, shows metadata, and trials Version N+1', async () => {
  const v1Settings = { ...HAND_BUILT_DEFAULTS, name: 'Saved look', request: 'White look', background: '#ffffff' };
  const v1 = await handBuiltMethodVersion(v1Settings);
  const v2Settings = { ...v1Settings, background: '#808080' };
  const v2 = (await successorProjectMethod(v1, [v1], await handBuiltMethodVersion(v2Settings)))!;
  const proof = { trials: ids.slice(0, 3).map(id => ({ sample: { id } })), parameters: {} };
  const v1SavedAt = Date.UTC(2026, 10, 15, 14, 30);
  const v2SavedAt = Date.UTC(2026, 10, 16, 9, 15);
  const method = {
    methodId: v1.methodId,
    name: v2.definition.name,
    versions: [
      { version: v1, proof, stale: false, savedAt: v1SavedAt },
      { version: v2, proof, stale: false, savedAt: v2SavedAt },
    ],
  };
  mocks.readSaved.mockResolvedValue({ methods: [method] });
  mocks.prove.mockImplementation(async (version, parameters, _trials, name?: string) => ({
    context: { parameters, version: name ? { ...version, definition: { ...version.definition, name } } : version } as never,
    proof,
  }));
  mocks.accept.mockResolvedValue(true);
  mocks.save.mockResolvedValue('saved');

  const user = userEvent.setup();
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={[]} /></TooltipProvider>);
  await screen.findByText(method.name);
  await user.click(screen.getByRole('button', { name: COPY.reviewMore }));
  await user.click(await screen.findByRole('menuitem', { name: COPY.versions }));

  expect(screen.getByText(COPY.versionsCount(2, 12))).toBeTruthy();
  const rows = within(document.querySelector('[data-project-method-saved]')!).getAllByRole('listitem');
  expect(rows).toHaveLength(2);
  expect(rows[0]!.textContent).toContain(COPY.versionSavedAt(v1SavedAt)!);
  expect(rows[0]!.textContent).toContain(projectMethodSettingsSummary(handBuiltSettingsOf(v1)!));
  expect(within(rows[0]!).getByRole('button', { name: COPY.useOlderVersion })).toBeTruthy();
  expect(within(rows[0]!).queryByRole('button', { name: COPY.rerun })).toBeNull();
  expect(within(rows[1]!).getByRole('button', { name: COPY.rerun })).toBeTruthy();

  await user.click(within(rows[0]!).getByRole('button', { name: COPY.useOlderVersion }));
  await waitFor(() => expect(cards()).toHaveLength(3));
  expect(mocks.tryOnSamples).toHaveBeenCalledTimes(1);
  const [, trialedVersion] = mocks.tryOnSamples.mock.calls[0]!;
  expect(trialedVersion).toMatchObject({
    version: 3,
    parentDigest: v2.contentDigest,
    contentDigest: v1.contentDigest,
  });

  await user.click(screen.getByRole('button', { name: COPY.acceptRemaining }));
  const saveButton = screen.getByRole('button', { name: COPY.saveVersion }) as HTMLButtonElement;
  await waitFor(() => expect(saveButton.disabled).toBe(false));
  await user.click(saveButton);
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
  expect(mocks.save.mock.calls[0]![1]).toMatchObject({ version: { version: 3, contentDigest: v1.contentDigest } });
});

it('saves an earlier version with its own step proofs, not the latest version’s', async () => {
  const { digestGeneralImageMethodDefinition } = await import('@/lib/automation/generalImage/methodProtocol');
  const { buildMethodCapabilityBinding } = await import('@/lib/automation/generalImage/methodRecipeProtocol');
  const { CAPABILITY_RUNTIME_DIGEST } = await import('@/lib/automation/generalImage/capability/capabilityProof');
  const binding = await buildMethodCapabilityBinding({
    capabilityId: 'cap-a', name: 'Check photo', sentence: 'Checks photo before applying look.', runtime: 'capability-js-v1',
    stdRevision: 'capability-std-v2', runtimeDigest: CAPABILITY_RUNTIME_DIGEST, stage: 'pre-check', inputKind: 'photo-rgba8',
    outputKind: 'verdict', limits: { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 2_000_000, maxMilliseconds: 250 },
    source: 'function run(photo, std, summary) { const o = std.u8(2); o[0] = 1; o[1] = 0; return o; }', proofDigest: '1'.repeat(64),
  });
  const v1Settings = { ...HAND_BUILT_DEFAULTS, name: 'Saved look', request: 'White look', background: '#ffffff' };
  const plain = await handBuiltMethodVersion(v1Settings);
  if (plain.definition.schema !== 'general-image-method-v6') throw new Error('expected a v6 look');
  const v1Def = { ...plain.definition, artifact: { ...plain.definition.artifact, capabilities: [binding] } };
  const v1 = { ...plain, definition: v1Def, contentDigest: await digestGeneralImageMethodDefinition(v1Def) };
  const v2 = (await successorProjectMethod(v1, [v1], await handBuiltMethodVersion({ ...v1Settings, background: '#808080' })))!;
  const proof = { trials: ids.slice(0, 3).map(id => ({ sample: { id } })), parameters: {} };
  const method = { methodId: v1.methodId, name: v2.definition.name, versions: [
    { version: v1, proof, stale: false, capabilityProofs: { 'cap-a': 'proof-for-v1' as never } },
    { version: v2, proof, stale: false, capabilityProofs: { 'cap-a': 'proof-for-v2' as never } },
  ] };
  mocks.readSaved.mockResolvedValue({ methods: [method] });
  mocks.prove.mockImplementation(async (version, parameters) => ({ context: { parameters, version } as never, proof }));
  mocks.accept.mockResolvedValue(true);
  mocks.save.mockResolvedValue('saved');

  const user = userEvent.setup();
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={[]} /></TooltipProvider>);
  await screen.findByText(method.name);
  await user.click(screen.getByRole('button', { name: COPY.reviewMore }));
  await user.click(await screen.findByRole('menuitem', { name: COPY.versions }));
  const rows = within(document.querySelector('[data-project-method-saved]')!).getAllByRole('listitem');
  await user.click(await within(rows[0]!).findByRole('button', { name: COPY.useOlderVersion }));
  await waitFor(() => expect(cards()).toHaveLength(3));
  await user.click(screen.getByRole('button', { name: COPY.acceptRemaining }));
  const saveButton = screen.getByRole('button', { name: COPY.saveVersion }) as HTMLButtonElement;
  await waitFor(() => expect(saveButton.disabled).toBe(false));
  await user.click(saveButton);
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
  expect(mocks.save.mock.calls[0]![1]).toMatchObject({ version: { version: 3, contentDigest: v1.contentDigest } });
  expect(mocks.save.mock.calls[0]![3]).toMatchObject({ capabilityProofs: { 'cap-a': 'proof-for-v1' } });
});

it('keeps Run for an older version that is rename-equivalent to the latest version', async () => {
  const v1Settings = { ...HAND_BUILT_DEFAULTS, name: 'Studio white', request: 'White look' };
  const v1 = await handBuiltMethodVersion(v1Settings);
  const v2 = (await successorProjectMethod(v1, [v1], await handBuiltMethodVersion({ ...handBuiltSettingsOf(v1)!, name: 'Studio renamed' })))!;
  const proof = { trials: ids.slice(0, 3).map(id => ({ sample: { id } })), parameters: {} };
  const method = {
    methodId: v1.methodId,
    name: v2.definition.name,
    versions: [
      { version: v1, proof, stale: false },
      { version: v2, proof, stale: false },
    ],
  };
  mocks.readSaved.mockResolvedValue({ methods: [method] });
  const user = userEvent.setup();
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={[]} /></TooltipProvider>);
  await screen.findByText(method.name);
  await user.click(screen.getByRole('button', { name: COPY.reviewMore }));
  await user.click(await screen.findByRole('menuitem', { name: COPY.versions }));

  const rows = within(document.querySelector('[data-project-method-saved]')!).getAllByRole('listitem');
  await waitFor(() => expect(within(rows[0]!).getByRole('button', { name: COPY.rerun })).toBeTruthy());
  expect(within(rows[0]!).queryByRole('button', { name: COPY.useOlderVersion })).toBeNull();
});

it('routes Use This Version to Samples when fewer than 3 original sample photos remain', async () => {
  const v1Settings = { ...HAND_BUILT_DEFAULTS, name: 'Saved look', request: 'White look', background: '#ffffff' };
  const v1 = await handBuiltMethodVersion(v1Settings);
  const v2 = (await successorProjectMethod(v1, [v1], await handBuiltMethodVersion({ ...v1Settings, background: '#808080' })))!;
  const v1Proof = { trials: ['deleted-1', 'deleted-2', 'a'].map(id => ({ sample: { id } })), parameters: {} };
  const v2Proof = { trials: ids.slice(0, 3).map(id => ({ sample: { id } })), parameters: {} };
  const method = {
    methodId: v1.methodId,
    name: v2.definition.name,
    versions: [
      { version: v1, proof: v1Proof, stale: false },
      { version: v2, proof: v2Proof, stale: false },
    ],
  };
  mocks.readSaved.mockResolvedValue({ methods: [method] });
  const user = userEvent.setup();
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={[]} /></TooltipProvider>);
  await screen.findByText(method.name);
  await user.click(screen.getByRole('button', { name: COPY.reviewMore }));
  await user.click(await screen.findByRole('menuitem', { name: COPY.versions }));

  const rows = within(document.querySelector('[data-project-method-saved]')!).getAllByRole('listitem');
  await user.click(within(rows[0]!).getByRole('button', { name: COPY.useOlderVersion }));
  await screen.findByText(COPY.chooseSamplesToReuseVersion);
  expect(mocks.tryOnSamples).not.toHaveBeenCalled();
});

it('renames an on-device Look directly to sample trial (skipping Settings) and keeps rename-only equivalence', async () => {
  const { version } = await savedLook();
  const user = userEvent.setup();
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={[]} /></TooltipProvider>);
  await screen.findByText(version.definition.name);
  await user.click(screen.getByRole('button', { name: COPY.reviewMore }));
  await user.click(await screen.findByRole('menuitem', { name: COPY.rename }));
  const input = screen.getByLabelText(COPY.renameTo);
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
