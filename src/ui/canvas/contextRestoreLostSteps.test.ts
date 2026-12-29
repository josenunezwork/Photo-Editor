import { expect, it } from 'vitest';

import type { ResourceManagerSnapshot } from '@/engine/ResourceManager';
import { createHistoryState, registerCommandBottomEvictionResources, withFreedCopies, type Command, type HistoryState } from '@/state/history';

import { checkpointAsResumed, copiesNewestFirst, dropLostSteps } from './contextRestoreLostSteps';

it('lets go of the steps up to the last one whose copy is lost, and keeps the photo and every later step', () => {
  const lost = new Set(['b']);
  const step = (label: string, holds?: string): Command => ({ label, do: () => undefined, undo: () => undefined, ...(holds ? { dispose: () => { lost.delete(holds); } } : {}) });
  const history: HistoryState = { ...createHistoryState(), undoStack: [step('one', 'a'), step('two', 'b'), step('three', 'c'), step('four')], redoStack: [step('undone')] };
  const session = { document: { id: 'open', layers: [{ id: 'photo' }] }, history };
  const resting = { document: { id: 'cold-photo', layers: [{ id: 'cold' }] }, history: { ...createHistoryState(), undoStack: [step('elsewhere', 'd')] } };
  let tabs = [{ id: 'tab', session }, { id: 'resting', session: resting }];
  let shown = session;
  const drop = () => dropLostSteps({ hasLostCopies: (_id, isKnown) => !isKnown && lost.size > 0, forgetLostCopies: () => { lost.clear(); }, isLayerResourcePaged: (id) => id === 'cold', residentLayerResourceIds: () => [], dispose: () => undefined }, () => ({
    tabs, activeTabId: 'tab', activeSession: shown,
    publishActiveSession: (next) => { shown = next; }, publishTabs: (next) => { tabs = next; },
  }));

  expect(drop()).toBe(true);
  expect(shown.document).toBe(session.document);
  expect(shown.history.undoStack.map(({ label }) => label)).toEqual(['three', 'four']);
  expect(shown.history.redoStack).toEqual(history.redoStack);
  expect(drop()).toBe(false);

  // A copy no step of the open photo holds never costs a photo that rests on the disk its steps.
  lost.add('nobody');
  drop();
  expect(tabs[1]!.session).toBe(resting);
});

it.each([false, true])('takes the steps of a lost copy only from the photo that owns it (its layers on the disk: %s)', (atRest) => {
  const lost = new Set(['far']);
  const photo = (id: string, ...holds: string[]) => ({ id, session: {
    document: { id, layers: [{ id: `${id}-layer` }] },
    history: { ...createHistoryState(), undoStack: holds.map((copy): Command => ({ label: copy, do: () => undefined, undo: () => undefined, dispose: () => { lost.delete(copy); } })) },
  } });
  let tabs = [photo('open', 'near'), photo('beside', 'far', 'later')];
  const open = tabs[0]!;
  const published: unknown[] = [];

  expect(dropLostSteps({
    hasLostCopies: (id) => lost.size > 0 && id !== 'open', forgetLostCopies: () => { lost.clear(); }, isLayerResourcePaged: () => atRest, residentLayerResourceIds: () => [], dispose: () => undefined,
  }, () => ({
    tabs, activeTabId: 'open', activeSession: open.session,
    publishActiveSession: (next) => { published.push(next); }, publishTabs: (next) => { tabs = next; },
  }))).toBe(true);

  expect(published).toEqual([]);
  expect(tabs.map(({ session }) => session.history.undoStack.map(({ label }) => label))).toEqual([['near'], ['later']]);
});

it.each([
  ['frees what the cleared steps of the open photo left on the card, and nothing another photo holds', [], ['photo', 'beside', 'copy-beside']],
  ['frees nothing while the open photo has a step, which may hold a copy it does not name', ['stays'], ['photo', 'cleared', 'beside', 'copy-beside']],
])('%s', (_name, steps, expected) => {
  const step = (label: string, ...holds: string[]): Command => ({ label, do: () => undefined, undo: () => undefined, dispose: withFreedCopies(() => undefined, holds) });
  const session = (id: string, layer: string, undoStack: Command[]) => ({ document: { id, layers: [{ id: layer }] }, history: { ...createHistoryState(), undoStack } });
  const open = session('open', 'photo', steps.map((label) => step(label)));
  const onCard = new Set(['photo', 'cleared', 'beside', 'copy-beside']);

  expect(dropLostSteps({
    hasLostCopies: () => false, forgetLostCopies: () => undefined, isLayerResourcePaged: () => false,
    residentLayerResourceIds: () => [...onCard], dispose: (id) => { onCard.delete(id); },
  }, () => ({
    tabs: [{ id: 'tab', session: open }, { id: 'other', session: session('other', 'beside', [step('elsewhere', 'copy-beside')]) }], activeTabId: 'tab', activeSession: open,
    publishActiveSession: () => undefined, publishTabs: () => undefined,
  }))).toBe(false);

  expect([...onCard]).toEqual(expected);
});

it('names the layers a merge took off the photo before the copies of older steps', () => {
  const step = (label: string, ...copies: string[]): Command => ({ label, do: () => undefined, undo: () => undefined, dispose: withFreedCopies(() => undefined, copies) });
  const merge = step('merge');
  registerCommandBottomEvictionResources(merge, ['merged-away'], () => undefined);

  expect(copiesNewestFirst([
    { ...createHistoryState(), undoStack: [step('one', 'a'), step('two', 'b'), merge], redoStack: [step('later', 'd'), step('next', 'c')] },
    { ...createHistoryState(), undoStack: [step('elsewhere', 'e')] },
  ])).toEqual(['merged-away', 'b', 'a', 'c', 'd', 'e']);
});

it('brings the resumed checkpoint up to the steps that stayed, so a second loss finds nothing missing', () => {
  const resource = (id: string, bytes: number) => ({ id, mask: null, source: { data: new Uint8Array(bytes) } });
  const snapshot = { version: 2, byteLength: 12, resources: [resource('photo', 8), resource('gone', 4)], selection: null, photoIds: ['photo'], leftOut: ['no-room'] } as unknown as ResourceManagerSnapshot;

  const next = checkpointAsResumed({ capturedAt: 5, signature: 'before', snapshot }, (id) => id === 'photo', { signature: 'after' });

  expect(next).toMatchObject({ capturedAt: 5, signature: 'after', snapshot: { byteLength: 8, leftOut: [] } });
  expect(next.snapshot.resources.map(({ id }) => id)).toEqual(['photo']);
});
