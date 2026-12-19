import { describe, expect, it, vi } from 'vitest';
import { checkpointThenReload, isStaleChunkError } from './retryableLazy';

describe('lazy reload guards', () => {
  it('requires both an HTTP gone response and a hashed chunk asset', () => {
    expect(isStaleChunkError(new Error('404 /assets/export-12345678.js'))).toBe(true);
    expect(isStaleChunkError(new Error('410 /agent-lazy/ask-Abcdef12.js'))).toBe(true);
    expect(isStaleChunkError(new Error('404 /assets/agent-run-Dr61_6Hf.css'))).toBe(true);
    expect(isStaleChunkError(new Error('404 /assets/export-12345678.mjs'))).toBe(true);
    expect(isStaleChunkError(new Error('Failed to fetch /assets/export-12345678.js'))).toBe(false);
    expect(isStaleChunkError(new Error('404 /photo.png'))).toBe(false);
    expect(isStaleChunkError(new Error('404 /export.js'))).toBe(false);
    expect(isStaleChunkError(new Error('404 /styles.css'))).toBe(false);
  });
  it('reloads only after a confirmed write and never after refusal or rejection', async () => {
    const events: string[] = [];
    await checkpointThenReload(async () => { events.push('write'); return true; }, () => events.push('reload'));
    expect(events).toEqual(['write', 'reload']);
    const reload = vi.fn();
    expect(await checkpointThenReload(async () => false, reload)).toBe(false);
    expect(await checkpointThenReload(async () => { throw new Error('quota'); }, reload)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});
