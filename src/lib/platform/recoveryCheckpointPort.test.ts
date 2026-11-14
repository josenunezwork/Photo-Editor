import { describe, expect, it, vi } from 'vitest';
import { flushRecoveryCheckpoint, registerRecoveryCheckpointWriter } from './recoveryCheckpointPort';

describe('recovery checkpoint port', () => {
  it('refuses confirmation without a live writer or when it rejects', async () => {
    expect(await flushRecoveryCheckpoint()).toEqual({ ok: false, saved: 0, failed: [] });
    const unregister = registerRecoveryCheckpointWriter(async () => { throw new Error('storage'); });
    expect((await flushRecoveryCheckpoint()).ok).toBe(false);
    unregister();
  });
  it('awaits the writer and retains per-tab failures', async () => {
    const result = { ok: false, saved: 2, failed: ['Portrait'] };
    let settle!: (value: typeof result) => void;
    const writer = vi.fn(() => new Promise<typeof result>((resolve) => { settle = resolve; }));
    const unregister = registerRecoveryCheckpointWriter(writer);
    let completed = false;
    const pending = flushRecoveryCheckpoint().then((value) => { completed = true; return value; });
    await Promise.resolve();
    expect(completed).toBe(false);
    settle(result);
    expect(await pending).toEqual(result);
    expect(writer).toHaveBeenCalledOnce();
    unregister();
  });
  it('does not confirm a canvas that unmounts during the write', async () => {
    let settle!: (value: { ok: boolean; saved: number; failed: string[] }) => void;
    const unregister = registerRecoveryCheckpointWriter(() => new Promise(resolve => { settle = resolve; }));
    const pending = flushRecoveryCheckpoint();
    unregister();
    settle({ ok: true, saved: 1, failed: [] });
    expect((await pending).ok).toBe(false);
  });
  it('does not let an old canvas unregister its replacement', async () => {
    const old = registerRecoveryCheckpointWriter(async () => ({ ok: false, saved: 0, failed: ['Old'] }));
    const current = registerRecoveryCheckpointWriter(async () => ({ ok: true, saved: 1, failed: [] }));
    old();
    expect(await flushRecoveryCheckpoint()).toEqual({ ok: true, saved: 1, failed: [] });
    current();
    expect((await flushRecoveryCheckpoint()).ok).toBe(false);
  });
});
