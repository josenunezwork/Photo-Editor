import { describe, expect, it } from 'vitest';
import { HISTORY_CLEAR_COPY, historyClearRetainedBytes } from './historyClearCopy';

describe('Clear History explanation', () => {
  it('formats retained edit memory with the shared size formatter', () => {
    expect(historyClearRetainedBytes(287661888)).toBe('about 274 MB of Undo history');
    expect(historyClearRetainedBytes(12.5 * 1024 * 1024)).toBe('about 13 MB of Undo history');
    expect(historyClearRetainedBytes(0)).toBe('about 0 B of Undo history');
  });
  it('states the consequence in one plain sentence', () => {
    expect(HISTORY_CLEAR_COPY.body).toBe('You will not be able to undo earlier edits in this document.');
  });
});
