// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectSampleTrial } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import { HAND_BUILT_SIZES, handBuiltSettingsOf } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { reviseHandBuiltLook } from '@/ui/projects/project-methods-lazy/handBuiltLookWords';
import { applyLookChip, restoreLookSnapshot, type LookChip } from './catalogueLookChips';
import { useProjectLookAuthoring, type ProjectLookSaved } from './useProjectLookAuthoring';

// A look changed with the proposal's chips and the same look changed in the dialog's settings form save identically:
// both run the real authoring hook (only the trial, accept, prove and save ports are stand-ins).
const mocks = vi.hoisted(() => ({ tryOnSamples: vi.fn(), readSource: vi.fn(), accept: vi.fn(), prove: vi.fn(), save: vi.fn(),
  learnBrandMarks: vi.fn() }));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodBrandMarks', async importOriginal => ({
  ...await importOriginal<typeof import('@/ui/projects/project-methods-lazy/projectMethodBrandMarks')>(),
  learnProjectBrandMarks: mocks.learnBrandMarks,
}));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodFlow', async importOriginal => ({
  ...await importOriginal<typeof import('@/ui/projects/project-methods-lazy/projectMethodFlow')>(),
  tryProjectMethodOnSamples: mocks.tryOnSamples, acceptProjectSample: mocks.accept, proveProjectMethod: mocks.prove,
  saveProvenProjectMethod: mocks.save,
}));
vi.mock('@/lib/automation/project/jobs/projectMethodSourceReader', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/project/jobs/projectMethodSourceReader')>(),
  readProjectMethodSource: mocks.readSource,
}));

const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
const project = { id: 'catalogue', documents: ids.map(id => ({ id, title: `Photo ${id}`, width: 4000, height: 3000,
  source: { kind: 'snapshot', tileDocumentId: id } })) } as LibraryProject;

beforeEach(() => {
  mocks.readSource.mockRejectedValue(new Error('Photo unavailable'));
  mocks.learnBrandMarks.mockResolvedValue(null);
  mocks.tryOnSamples.mockImplementation(async (_project, _version, _parameters, refIds: readonly string[], _read,
    onProgress: (done: number, trial: ProjectSampleTrial) => void) => refIds.map((refId, index) => {
    const trial = { refId, witness: { id: refId }, trial: { sample: { id: refId }, result: { status: 'checks-passed', receipt: { checks: [] } } },
      reason: null } as unknown as ProjectSampleTrial;
    onProgress(index + 1, trial);
    return trial;
  }));
  mocks.accept.mockResolvedValue(true);
  mocks.prove.mockImplementation(async (version, parameters, trials: readonly ProjectSampleTrial[]) => ({
    context: { version, parameters } as never, proof: { trials: trials.map(trial => ({ sample: { id: trial.refId } })) } }));
  mocks.save.mockResolvedValue('saved');
});
afterEach(() => { cleanup(); vi.resetAllMocks(); });

type Authoring = ReturnType<typeof useProjectLookAuthoring>;

/** Samples chosen, the default look tried: where the page's proposal stands when its chips turn on. */
async function proposedLook() {
  const onLookSaved = vi.fn<(saved: ProjectLookSaved) => void>();
  const hook = renderHook(() => {
    const [view, setView] = useState<string>('samples');
    const [, setMessage] = useState<string | null>(null);
    return useProjectLookAuthoring({ project, selectedIds: [], view, setView, setMessage, rereadSaved: async () => ({ methods: [] }), onLookSaved });
  });
  act(() => hook.result.current.setManualSamples(['a', 'b', 'c']));
  act(() => hook.result.current.continueFromSamples());
  await act(async () => { await hook.result.current.tryOnSamples(); });
  await waitFor(() => expect(hook.result.current.trialProgress).toBeNull());
  return { ...hook, onLookSaved };
}

async function trySaveAndRead(result: { readonly current: Authoring }, onLookSaved: ReturnType<typeof vi.fn>) {
  await act(async () => { await result.current.tryOnSamples(); });
  await waitFor(() => expect(result.current.trialProgress).toBeNull());
  await act(async () => { await result.current.acceptSamples(result.current.remaining); });
  await waitFor(() => expect(result.current.proof).not.toBeNull());
  await act(async () => { await result.current.save(); });
  expect(onLookSaved).toHaveBeenCalledTimes(1);
  return (onLookSaved.mock.calls[0]![0] as ProjectLookSaved).version;
}

it('saves the same look whether it was changed with the chips or in the dialog\'s settings form', async () => {
  // Chips: Light grey, More room, Square 2000, Soft shadow.
  const chips = await proposedLook();
  const chip = (change: LookChip) => act(() => {
    const a = chips.result.current;
    expect(applyLookChip({ settings: a.settings, photoSize: a.photoDefaults.size, updateSettings: a.updateSettings, usePhotoSize: a.usePhotoSize }, change)).toBe(true);
  });
  const startMargin = chips.result.current.settings.margin;
  chip({ kind: 'background', value: '#f2f2f2' });
  chip({ kind: 'room', direction: 1 });
  chip({ kind: 'size', value: 'square-2000' });
  chip({ kind: 'shadow', on: true });
  const byChips = await trySaveAndRead(chips.result, chips.onLookSaved);

  // The dialog's form: size select, background toggle, shadow toggle, margin slider (it sends percent / 100).
  cleanup();
  const dialog = await proposedLook();
  const form = (change: (a: Authoring) => void) => act(() => change(dialog.result.current));
  form(a => a.updateSettings({ ...a.settings, size: HAND_BUILT_SIZES['square-2000'] }));
  form(a => a.updateSettings({ ...a.settings, background: '#f2f2f2' }));
  form(a => a.updateSettings({ ...a.settings, shadow: 'add' }));
  form(a => a.updateSettings({ ...a.settings, margin: Math.round((startMargin * 100 + 5) * 10) / 1000 }));
  const byDialog = await trySaveAndRead(dialog.result, dialog.onLookSaved);

  expect(handBuiltSettingsOf(byChips)).toMatchObject({ background: '#f2f2f2', shadow: 'add', size: { width: 2000, height: 2000 } });
  expect(handBuiltSettingsOf(byChips)).toEqual(handBuiltSettingsOf(byDialog));
  // Same definition, byte for byte: the name, purpose, checks and every helper agree, not only the settings read back.
  expect(byChips.contentDigest).toBe(byDialog.contentDigest);
});

it('Original size goes back to the photos\' own size the way the dialog\'s "photos" choice does', async () => {
  const chips = await proposedLook();
  const photos = chips.result.current.settings.size;
  expect(photos).toEqual({ width: 4000, height: 3000 });
  const apply = (change: LookChip) => act(() => {
    const a = chips.result.current;
    applyLookChip({ settings: a.settings, photoSize: a.photoDefaults.size, updateSettings: a.updateSettings, usePhotoSize: a.usePhotoSize }, change);
  });
  apply({ kind: 'size', value: 'square-1600' });
  expect(chips.result.current.settings.size).toEqual({ width: 1600, height: 1600 });
  apply({ kind: 'size', value: 'photos' });
  expect(chips.result.current.settings.size).toEqual(photos);
});

it('saves the same look whether it was typed or made with the chips', async () => {
  const chips = await proposedLook();
  const chip = (change: LookChip) => act(() => {
    const a = chips.result.current;
    applyLookChip({ settings: a.settings, photoSize: a.photoDefaults.size, updateSettings: a.updateSettings, usePhotoSize: a.usePhotoSize }, change);
  });
  chip({ kind: 'background', value: '#f2f2f2' });
  chip({ kind: 'room', direction: 1 });
  chip({ kind: 'size', value: 'square-2000' });
  chip({ kind: 'shadow', on: true });
  const byChips = await trySaveAndRead(chips.result, chips.onLookSaved);

  cleanup();
  const typed = await proposedLook();
  // The proposal's typed path: the words read into whole settings, made through the same form calls as Undo Change.
  act(() => {
    const a = typed.result.current;
    const revision = reviseHandBuiltLook({ words: 'Light grey and a bit more room, square 2000 with a soft shadow', settings: a.settings,
      photoSize: a.photoDefaults.size });
    if (revision.kind !== 'change') throw new Error(revision.reply);
    restoreLookSnapshot({ settings: a.settings, photoSize: a.photoDefaults.size, updateSettings: a.updateSettings, usePhotoSize: a.usePhotoSize },
      { settings: revision.settings, photoSize: revision.followsPhotos });
  });
  const byWords = await trySaveAndRead(typed.result, typed.onLookSaved);
  expect(handBuiltSettingsOf(byWords)).toMatchObject({ background: '#f2f2f2', shadow: 'add', size: { width: 2000, height: 2000 } });
  expect(byWords.contentDigest).toBe(byChips.contentDigest);
});
