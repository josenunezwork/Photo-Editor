import { expect, it } from 'vitest';

import { createHistoryState, type Command, type HistoryState } from '@/state/history';

import { dropLostSteps } from './contextRestoreLostSteps';

it('lets go of the steps up to the last one whose copy is lost, and keeps the photo and every later step', () => {
  const lost = new Set(['b']);
  const step = (label: string, holds?: string): Command => ({ label, do: () => undefined, undo: () => undefined, ...(holds ? { dispose: () => { lost.delete(holds); } } : {}) });
  const history: HistoryState = { ...createHistoryState(), undoStack: [step('one', 'a'), step('two', 'b'), step('three', 'c'), step('four')], redoStack: [step('undone')] };
  const session = { document: 'photo', history };
  let shown = session;
  const drop = () => dropLostSteps({ hasLostCopies: () => lost.size > 0, forgetLostCopies: () => { lost.clear(); } }, () => ({
    tabs: [{ id: 'tab', session }], activeTabId: 'tab', activeSession: shown,
    publishActiveSession: (next) => { shown = next; }, publishTabs: () => undefined,
  }));

  expect(drop()).toBe(true);
  expect(shown.document).toBe('photo');
  expect(shown.history.undoStack.map(({ label }) => label)).toEqual(['three', 'four']);
  expect(shown.history.redoStack).toEqual(history.redoStack);
  expect(drop()).toBe(false);
});
