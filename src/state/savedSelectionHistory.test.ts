import { describe, expect, it } from 'vitest';

import { MAX_SAVED_SELECTION_BYTES, savedSelectionToSelection, type SavedSelection } from '@/model/SavedSelection';

import type { Command } from './history';
import { createSavedSelectionHistory } from './savedSelectionHistory';

const record = (id: string, h: number): SavedSelection => ({
  id, name: id, width: 8192, height: 8192, bounds: { x: 0, y: 0, w: 8192, h }, feather: 0, encoding: 'raw8', data: new Uint8Array(8192 * h),
});

describe('room for saved selections that moved with the photo', () => {
  it('empties the largest until the rest fit, so that the step itself never fails', () => {
    const history = createSavedSelectionHistory();
    const command: Command = { label: 'Rotate', do: () => undefined, undo: () => undefined };
    const before = [record('small', 1), record('big', 2)];
    const moved = [record('small', 1), record('big', MAX_SAVED_SELECTION_BYTES / 8192 + 1)];
    const sources = { protectedDocumentIds: ['d'], histories: [], commands: [], retainedTargets: [] };
    const { after } = history.registerMoved({ d: before }, command, 'd', moved, sources);
    expect(after[0]).toBe(moved[0]);
    expect(after[1]).toMatchObject({ id: 'big', name: 'big' });
    expect(savedSelectionToSelection(after[1]!, 4, 4)).toBeNull();
    expect(history.plan({ d: before }, 'd', after, sources, command)).not.toBeNull();
  });
});
