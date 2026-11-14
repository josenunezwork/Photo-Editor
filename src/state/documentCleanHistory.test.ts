import { describe, expect, it } from 'vitest';

import { createDocumentCleanHistory } from './documentCleanHistory';
import { createHistoryState, detachHistory, planPushCommand, redoCommand, undoCommand, type Command, type HistoryState } from './history';

function fixture(clean = true, maxDepth = 100) {
  const tracker = createDocumentCleanHistory();
  let history = { ...createHistoryState(), maxDepth };
  tracker.initialize(history, clean);
  return {
    tracker,
    history: () => history,
    push(key?: string) {
      const command: Command = { label: 'Edit', do: () => {}, undo: () => {}, coalesceKey: key };
      const next = planPushCommand(history, command).history;
      tracker.push(history, next, command);
      history = next;
    },
    replay(direction: 'undo' | 'redo') {
      const result = direction === 'undo' ? undoCommand(history) : redoCommand(history);
      if (!result.command) throw new Error('Expected a command');
      tracker.replay(history, result.history, result.command, direction);
      history = result.history;
      return tracker.isClean(history);
    },
    replace(next: HistoryState) { history = next; },
  };
}

describe('document clean history identity', () => {
  it('clears dirty at the opened state and marks redo dirty again', () => {
    const test = fixture(); test.push();
    expect(test.tracker.isClean(test.history())).toBe(false);
    expect(test.replay('undo')).toBe(true);
    expect(test.replay('redo')).toBe(false);
  });

  it('matches a saved midpoint from either direction and rejects a divergent branch', () => {
    const test = fixture(); test.push(); test.tracker.save(test.history()); test.push();
    expect(test.replay('undo')).toBe(true);
    expect(test.replay('undo')).toBe(false);
    expect(test.replay('redo')).toBe(true);
    test.replay('undo'); test.push();
    expect(test.tracker.isClean(test.history())).toBe(false);
    expect(test.replay('undo')).toBe(false);
  });

  it('retains a reachable saved endpoint after front trimming', () => {
    const test = fixture(true, 2); test.push(); test.tracker.save(test.history()); test.push(); test.push();
    expect(test.replay('undo')).toBe(false);
    expect(test.replay('undo')).toBe(true);
  });

  it('never treats zero entries as proof of a saved state after trimming or for a new document', () => {
    const trimmed = fixture(true, 1); trimmed.push(); trimmed.push();
    expect(trimmed.replay('undo')).toBe(false);
    expect(trimmed.history().undoStack).toHaveLength(0);
    const blank = fixture(false); blank.push();
    expect(blank.replay('undo')).toBe(false);
  });

  it('preserves the pre-gesture boundary when coalescing and loses a saved superseded midpoint', () => {
    const test = fixture(); test.push('drag'); test.tracker.save(test.history()); test.push('drag');
    expect(test.replay('undo')).toBe(false);
    expect(test.replay('redo')).toBe(false);
    const cleanStart = fixture(); cleanStart.push('drag'); cleanStart.push('drag');
    expect(cleanStart.replay('undo')).toBe(true);
  });

  it('does not borrow a saved direct-mutation cursor for a coalesced inverse', () => {
    const test = fixture(); test.push('drag');
    test.tracker.invalidate(test.history()); test.tracker.save(test.history()); test.push('drag');
    expect(test.replay('undo')).toBe(false);
  });

  it('carries a dirty cursor through Clear History without inventing a clean baseline', () => {
    const test = fixture(); test.push();
    const detached = detachHistory(test.history()); test.tracker.carry(test.history(), detached); test.replace(detached);
    expect(test.tracker.isClean(detached)).toBe(false);
    test.push(); expect(test.replay('undo')).toBe(false);
  });

  it('refuses clean replay from an unknown or directly changed cursor', () => {
    const test = fixture(); test.push(); test.tracker.invalidate(test.history());
    expect(test.replay('undo')).toBe(false);
    const other = fixture(); other.push(); other.replace({ ...other.history() });
    expect(other.replay('undo')).toBe(false);
  });
});
