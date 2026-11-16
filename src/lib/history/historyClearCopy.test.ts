import { describe, expect, it } from 'vitest';
import { HISTORY_CLEAR_COPY, historyClearRetainedBytes } from './historyClearCopy';

describe('Clear History explanation', () => {
  it('expresses retained edit memory in megabytes, including small histories', () => {
    expect(historyClearRetainedBytes(12.5 * 1024 * 1024)).toContain('12.5 MB');
    expect(historyClearRetainedBytes(0)).toContain('0.0 MB');
  });
  it('explains memory gain, lost undo and snapshots, and the unchanged current image', () => {
    expect(HISTORY_CLEAR_COPY.body).toMatch(/Free memory/);
    expect(HISTORY_CLEAR_COPY.body).toMatch(/current image stays/);
    expect(HISTORY_CLEAR_COPY.body).toMatch(/Undo and Redo/);
    expect(HISTORY_CLEAR_COPY.body).toMatch(/snapshots/);
    expect(HISTORY_CLEAR_COPY.body).toMatch(/cannot be undone/);
  });
});
