import { expect, it } from 'vitest';

import { createHistoryState, type Command, type HistoryState } from '@/state/history';

import { dropLostSteps } from './contextRestoreLostSteps';

it('lets go of the steps up to the last one whose copy is lost, and keeps the photo and every later step', () => {
  const lost = new Set(['b']);
  const step = (label: string, holds?: string): Command => ({ label, do: () => undefined, undo: () => undefined, ...(holds ? { dispose: () => { lost.delete(holds); } } : {}) });
  const history: HistoryState = { ...createHistoryState(), undoStack: [step('one', 'a'), step('two', 'b'), step('three', 'c'), step('four')], redoStack: [step('undone')] };
  const session = { document: { layers: [{ id: 'photo' }] }, history };
  const resting = { document: { layers: [{ id: 'cold' }] }, history: { ...createHistoryState(), undoStack: [step('elsewhere', 'd')] } };
  let tabs = [{ id: 'tab', session }, { id: 'resting', session: resting }];
  let shown = session;
  const drop = () => dropLostSteps({ hasLostCopies: () => lost.size > 0, forgetLostCopies: () => { lost.clear(); }, isLayerResourcePaged: (id) => id === 'cold' }, () => ({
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
