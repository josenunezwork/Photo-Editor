import { describe, expect, it, vi } from 'vitest';
import {
  type Command,
  clearHistory,
  createHistoryState,
  pushCommand,
  redoCommand,
  undoCommand,
} from './history';

function cmd(label: string, dispose?: () => void, extra: Partial<Command> = {}): Command {
  return { label, do: () => {}, undo: () => {}, dispose, ...extra };
}

describe('pushCommand / undo / redo', () => {
  it('pushes onto the undo stack and clears redo', () => {
    let h = createHistoryState();
    h = pushCommand(h, cmd('a'));
    h = pushCommand(h, cmd('b'));
    expect(h.undoStack.map((c) => c.label)).toEqual(['a', 'b']);
    expect(h.redoStack).toHaveLength(0);
  });

  it('moves commands between stacks on undo/redo without disposing them', () => {
    const disposeA = vi.fn();
    let h = createHistoryState();
    h = pushCommand(h, cmd('a', disposeA));
    const undone = undoCommand(h);
    h = undone.history;
    expect(undone.command?.label).toBe('a');
    expect(h.undoStack).toHaveLength(0);
    expect(h.redoStack).toHaveLength(1);
    // ordinary undo must NOT dispose — the snapshot is still needed for redo
    expect(disposeA).not.toHaveBeenCalled();

    const redone = redoCommand(h);
    h = redone.history;
    expect(redone.command?.label).toBe('a');
    expect(disposeA).not.toHaveBeenCalled();
  });
});

describe('dispose fires only on permanent drop', () => {
  it('disposes the cleared redo branch on a divergent edit', () => {
    const disposeB = vi.fn();
    let h = createHistoryState();
    h = pushCommand(h, cmd('a'));
    h = pushCommand(h, cmd('b', disposeB));
    h = undoCommand(h).history; // b -> redo
    expect(disposeB).not.toHaveBeenCalled();
    h = pushCommand(h, cmd('c')); // divergent edit clears redo branch (b)
    expect(disposeB).toHaveBeenCalledTimes(1);
    expect(h.redoStack).toHaveLength(0);
  });

  it('disposes the oldest command when the depth cap is exceeded', () => {
    const disposeOldest = vi.fn();
    let h = createHistoryState(3);
    h = pushCommand(h, cmd('1', disposeOldest));
    h = pushCommand(h, cmd('2'));
    h = pushCommand(h, cmd('3'));
    expect(disposeOldest).not.toHaveBeenCalled();
    h = pushCommand(h, cmd('4')); // exceeds depth 3 -> drop '1'
    expect(disposeOldest).toHaveBeenCalledTimes(1);
    expect(h.undoStack.map((c) => c.label)).toEqual(['2', '3', '4']);
  });

  it('disposes the oldest command when the memory cap is exceeded', () => {
    const disposeOldest = vi.fn();
    // tiny memory cap so the 2nd push trims the 1st
    let h = createHistoryState(120, 100);
    h = pushCommand(h, cmd('big1', disposeOldest, { memoryBytes: 80 }));
    h = pushCommand(h, cmd('big2', undefined, { memoryBytes: 80 }));
    expect(disposeOldest).toHaveBeenCalledTimes(1);
    expect(h.undoStack.map((c) => c.label)).toEqual(['big2']);
  });

  it('clearHistory disposes every command in both stacks', () => {
    const a = vi.fn();
    const b = vi.fn();
    let h = createHistoryState();
    h = pushCommand(h, cmd('a', a));
    h = pushCommand(h, cmd('b', b));
    h = undoCommand(h).history; // b -> redo, a in undo
    h = clearHistory(h);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    expect(h.undoStack).toHaveLength(0);
    expect(h.redoStack).toHaveLength(0);
  });

  it('disposes a superseded command when coalescing', () => {
    const first = vi.fn();
    let h = createHistoryState();
    h = pushCommand(h, cmd('stroke', first, { coalesceKey: 'k' }));
    h = pushCommand(h, cmd('stroke', undefined, { coalesceKey: 'k' }));
    expect(first).toHaveBeenCalledTimes(1);
    expect(h.undoStack).toHaveLength(1);
  });
});
