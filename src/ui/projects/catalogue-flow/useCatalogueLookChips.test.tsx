// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { waitForHook as waitFor } from '@/test/waitForHook';
import { useRef, useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { ProjectSampleTrial } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import type { HandBuiltMethodSettings } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { reviseHandBuiltLook } from '@/ui/projects/project-methods-lazy/handBuiltLookWords';
import { useCatalogueLookChips } from './useCatalogueLookChips';

// A version here carries the settings it was built from, so the hook can tell a result made with the shown settings.
vi.mock('@/ui/projects/project-methods-lazy/projectMethodHandBuilt', async importOriginal => ({
  ...await importOriginal<typeof import('@/ui/projects/project-methods-lazy/projectMethodHandBuilt')>(),
  handBuiltSettingsOf: (version: { settings: HandBuiltMethodSettings }) => version.settings,
}));
afterEach(() => cleanup());

const photoSize = { width: 4000, height: 3000 };
const initial: HandBuiltMethodSettings = { name: '', request: '', margin: 0.1, background: '#ffffff', shadow: 'keep', size: photoSize };
const passed = (refId: string) => ({ refId, trial: { result: { status: 'checks-passed' } } }) as unknown as ProjectSampleTrial;

interface Try { readonly settings: HandBuiltMethodSettings; readonly signal: AbortSignal; readonly finish: () => void }

/**
 * A stand-in for the authoring hook with its real contract: Try on Samples reads the settings of the render it was
 * taken from, starts a trial with a fresh controller (the version is set as the trial starts) and resolves when the
 * trial ends; an aborted trial ends without results.
 */
function renderChips() {
  const tries: Try[] = [];
  let inFlight = 0, maxInFlight = 0;
  const hook = renderHook(() => {
    // As in the authoring hook, an unset size follows the photos.
    const [draft, setSettings] = useState<HandBuiltMethodSettings>({ ...initial, size: undefined });
    const settings = { ...draft, size: draft.size ?? photoSize };
    const [version, setVersion] = useState<{ settings: HandBuiltMethodSettings } | null>({ settings: initial });
    const [trials, setTrials] = useState<readonly ProjectSampleTrial[]>(['a', 'b', 'c'].map(passed));
    const sampleTrial = useRef<AbortController | null>(null);
    const chips = useCatalogueLookChips({
      settings, photoDefaults: { size: photoSize }, version: version as unknown as GeneralImageMethodVersion, trials, previousTrials: [],
      updateSettings: next => setSettings(next), usePhotoSize: () => setSettings(current => ({ ...current, size: undefined })),
      sampleTrial,
      tryOnSamples: () => new Promise<void>(resolve => {
        const controller = new AbortController();
        sampleTrial.current = controller;
        inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
        setTrials([]); setVersion({ settings });
        const finish = () => {
          if (!controller.signal.aborted) setTrials(['a', 'b', 'c'].map(passed));
          inFlight--; resolve();
        };
        tries.push({ settings, signal: controller.signal, finish });
      }),
    });
    return { chips, settings };
  });
  return { ...hook, tries, maxInFlight: () => maxInFlight };
}

it('coalesces rapid clicks into one try of the last settings', async () => {
  const { result, tries } = renderChips();
  act(() => { result.current.chips.choose({ kind: 'background', value: '#f2f2f2' }); });
  act(() => { result.current.chips.choose({ kind: 'room', direction: 1 }); });
  act(() => { result.current.chips.choose({ kind: 'size', value: 'square-2000' }); });
  expect(result.current.chips.busy).toBe(true);
  // The selected chips follow the settings at once, before any try.
  expect(result.current.chips.view).toMatchObject({ background: '#f2f2f2', size: 'square-2000' });
  expect(result.current.chips.fresh).toBe(false);
  await waitFor(() => expect(tries).toHaveLength(1));
  expect(tries[0]!.settings).toMatchObject({ background: '#f2f2f2', margin: 0.15, size: { width: 2000, height: 2000 } });
  // While the new try runs, each sample's previous result is still there to show, dimmed.
  expect([...result.current.chips.lastShown.keys()]).toEqual(['a', 'b', 'c']);
  act(() => tries[0]!.finish());
  await waitFor(() => expect(result.current.chips.busy).toBe(false));
  expect(result.current.chips.fresh).toBe(true);
  expect(tries).toHaveLength(1);
  expect(result.current.chips.canUndo).toBe(true);
});

it('stops a running try for a newer change and never runs two at once, so the last change wins', async () => {
  const { result, tries, maxInFlight } = renderChips();
  act(() => { result.current.chips.choose({ kind: 'room', direction: 1 }); });
  await waitFor(() => expect(tries).toHaveLength(1));
  act(() => { result.current.chips.choose({ kind: 'background', value: '#f2f2f2' }); });
  act(() => { result.current.chips.choose({ kind: 'shadow', on: true }); });
  // The running try is stopped; the newer settings wait for it to end rather than run beside it.
  await waitFor(() => expect(tries[0]!.signal.aborted).toBe(true));
  expect(tries).toHaveLength(1);
  act(() => tries[0]!.finish());
  await waitFor(() => expect(tries).toHaveLength(2));
  expect(tries[1]!.settings).toMatchObject({ margin: 0.15, background: '#f2f2f2', shadow: 'add' });
  // The stopped try's results never land: the samples stay empty (showing their previous results) until the newest try.
  expect(result.current.chips.busy).toBe(true);
  act(() => tries[1]!.finish());
  await waitFor(() => expect(result.current.chips.busy).toBe(false));
  expect(result.current.chips.fresh).toBe(true);
  expect(maxInFlight()).toBe(1);
  expect(tries).toHaveLength(2);
});

it('Undo Change steps back through the changes made here and tries each step', async () => {
  const { result, tries } = renderChips();
  act(() => { result.current.chips.choose({ kind: 'size', value: 'square-1600' }); });
  await waitFor(() => expect(tries).toHaveLength(1));
  act(() => tries[0]!.finish());
  act(() => { result.current.chips.choose({ kind: 'room', direction: -1 }); });
  await waitFor(() => expect(tries).toHaveLength(2));
  act(() => tries[1]!.finish());
  await waitFor(() => expect(result.current.chips.busy).toBe(false));
  expect(result.current.settings).toMatchObject({ margin: 0.05, size: { width: 1600, height: 1600 } });

  act(() => result.current.chips.undo());
  expect(result.current.settings).toMatchObject({ margin: 0.1, size: { width: 1600, height: 1600 } });
  await waitFor(() => expect(tries).toHaveLength(3));
  act(() => tries[2]!.finish());
  act(() => result.current.chips.undo());
  // Back to the photos' own size through the form's "photos" choice, and nothing left to undo.
  expect(result.current.settings.size).toEqual(photoSize);
  expect(result.current.chips.view.size).toBe('photos');
  expect(result.current.chips.canUndo).toBe(false);
  await waitFor(() => expect(tries).toHaveLength(4));
  act(() => tries[3]!.finish());
  await waitFor(() => expect(result.current.chips.busy).toBe(false));
});

it('counts clicks coalesced into one try as one undo step', async () => {
  const { result, tries } = renderChips();
  act(() => { result.current.chips.choose({ kind: 'background', value: '#f2f2f2' }); });
  act(() => { result.current.chips.choose({ kind: 'room', direction: 1 }); });
  act(() => { result.current.chips.choose({ kind: 'size', value: 'square-2000' }); });
  await waitFor(() => expect(tries).toHaveLength(1));
  act(() => tries[0]!.finish());
  await waitFor(() => expect(result.current.chips.busy).toBe(false));
  // One press returns to the last tried look, the one from before the three clicks.
  act(() => result.current.chips.undo());
  expect(result.current.settings).toMatchObject({ background: '#ffffff', margin: 0.1, size: photoSize });
  expect(result.current.chips.canUndo).toBe(false);
  await waitFor(() => expect(tries).toHaveLength(2));
  act(() => tries[1]!.finish());
  await waitFor(() => expect(result.current.chips.busy).toBe(false));
});

it('a click made while a try runs starts a new undo step that returns to the look being tried', async () => {
  const { result, tries } = renderChips();
  act(() => { result.current.chips.choose({ kind: 'room', direction: 1 }); });
  await waitFor(() => expect(tries).toHaveLength(1));
  act(() => { result.current.chips.choose({ kind: 'background', value: '#f2f2f2' }); });
  act(() => { result.current.chips.choose({ kind: 'shadow', on: true }); });
  await waitFor(() => expect(tries[0]!.signal.aborted).toBe(true));
  act(() => tries[0]!.finish());
  await waitFor(() => expect(tries).toHaveLength(2));
  act(() => tries[1]!.finish());
  await waitFor(() => expect(result.current.chips.busy).toBe(false));
  act(() => result.current.chips.undo());
  // The two later clicks are one step; the first click's look (more room) is what comes back.
  expect(result.current.settings).toMatchObject({ margin: 0.15, background: '#ffffff', shadow: 'keep' });
  expect(result.current.chips.canUndo).toBe(true);
  await waitFor(() => expect(tries).toHaveLength(3));
  act(() => tries[2]!.finish());
  await waitFor(() => expect(result.current.chips.busy).toBe(false));
});

it('adopts settings changed elsewhere as one undoable change and tries them', async () => {
  const { result, tries } = renderChips();
  act(() => { result.current.chips.adopt({ ...initial, margin: 0.3, background: '#f2f2f2' }); });
  expect(result.current.settings).toMatchObject({ margin: 0.3, background: '#f2f2f2' });
  expect(result.current.chips.busy).toBe(true);
  await waitFor(() => expect(tries).toHaveLength(1));
  expect(tries[0]!.settings).toMatchObject({ margin: 0.3, background: '#f2f2f2' });
  act(() => tries[0]!.finish());
  await waitFor(() => expect(result.current.chips.busy).toBe(false));
  expect(result.current.chips.canUndo).toBe(true);
  // Settings already shown are not adopted again: no change, no try.
  act(() => { result.current.chips.adopt(result.current.settings); });
  expect(result.current.chips.busy).toBe(false);
  expect(tries).toHaveLength(1);
});

it('a typed change goes the chips\' way: coalesced with a click, one undo step, and Original size follows the photos', async () => {
  const { result, tries } = renderChips();
  const typed = (words: string) => act(() => {
    const revision = reviseHandBuiltLook({ words, settings: result.current.settings, photoSize });
    if (revision.kind !== 'change') throw new Error(revision.reply);
    expect(result.current.chips.revise(revision.settings, revision.followsPhotos)).toBe(true);
  });
  act(() => { result.current.chips.choose({ kind: 'shadow', on: true }); });
  typed('light grey and a bit more room, square 2000');
  // The selected chips read the typed settings at once.
  expect(result.current.chips.view).toMatchObject({ background: '#f2f2f2', size: 'square-2000', shadow: true });
  await waitFor(() => expect(tries).toHaveLength(1));
  expect(tries[0]!.settings).toMatchObject({ background: '#f2f2f2', margin: 0.15, size: { width: 2000, height: 2000 }, shadow: 'add' });
  act(() => tries[0]!.finish());
  await waitFor(() => expect(result.current.chips.busy).toBe(false));

  typed('original size');
  expect(result.current.chips.view.size).toBe('photos');
  await waitFor(() => expect(tries).toHaveLength(2));
  act(() => tries[1]!.finish());
  await waitFor(() => expect(result.current.chips.busy).toBe(false));
  // Settings already shown change nothing and start no try.
  act(() => { expect(result.current.chips.revise(result.current.settings, true)).toBe(false); });

  act(() => result.current.chips.undo());
  expect(result.current.settings).toMatchObject({ size: { width: 2000, height: 2000 }, background: '#f2f2f2' });
  act(() => result.current.chips.undo());
  expect(result.current.settings).toMatchObject({ background: '#ffffff', margin: 0.1, shadow: 'keep', size: photoSize });
  expect(result.current.chips.canUndo).toBe(false);
  await waitFor(() => expect(tries).toHaveLength(3));
  act(() => tries[2]!.finish());
  await waitFor(() => expect(result.current.chips.busy).toBe(false));
});

it('a shadow the dialog removed stays removed through Soft Shadow on and off, and Undo Change brings back its colour', async () => {
  const { result, tries } = renderChips();
  act(() => { result.current.chips.adopt({ ...initial, shadow: 'remove', background: '#ffeedd' }); });
  expect(result.current.chips.view).toMatchObject({ shadow: false, background: '#ffeedd', customBackground: '#ffeedd' });
  // The dialog's change is tried as its own step, so Undo Change later returns to it.
  await waitFor(() => expect(tries).toHaveLength(1));
  act(() => tries[0]!.finish());
  await waitFor(() => expect(result.current.chips.busy).toBe(false));
  act(() => { result.current.chips.choose({ kind: 'shadow', on: true }); });
  expect(result.current.settings.shadow).toBe('add');
  act(() => { result.current.chips.choose({ kind: 'background', value: '#ffffff' }); });
  act(() => { result.current.chips.choose({ kind: 'shadow', on: false }); });
  expect(result.current.settings).toMatchObject({ shadow: 'remove', background: '#ffffff' });
  await waitFor(() => expect(tries).toHaveLength(2));
  act(() => tries[1]!.finish());
  await waitFor(() => expect(result.current.chips.busy).toBe(false));
  act(() => result.current.chips.undo());
  expect(result.current.settings).toMatchObject({ shadow: 'remove', background: '#ffeedd' });
  expect(result.current.chips.view.customBackground).toBe('#ffeedd');
  await waitFor(() => expect(tries).toHaveLength(3));
  act(() => tries[2]!.finish());
  await waitFor(() => expect(result.current.chips.busy).toBe(false));
});
