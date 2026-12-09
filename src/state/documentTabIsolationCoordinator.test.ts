import { describe, expect, it, vi } from 'vitest';
import { runTransientDocumentIsolation, TransientIsolationCleanupError } from './documentTabIsolationCoordinator';

function ports(overrides: Partial<Parameters<typeof runTransientDocumentIsolation<string, string, string>>[1]> = {}) {
  return {
    acquire: vi.fn(() => 'token'), publishLease: vi.fn(), clearLease: vi.fn(), work: vi.fn(async () => 'done'),
    assertActive: vi.fn(), restore: vi.fn(), restorationHolds: vi.fn(() => true),
    release: vi.fn((_token: string, restorationHolds: () => boolean, onReleased: () => void) => {
      if (!restorationHolds()) throw new Error('restoration failed');
      onReleased();
    }),
    disposeTransient: vi.fn(), quarantine: vi.fn(), finish: vi.fn(), ...overrides,
  };
}
describe('runTransientDocumentIsolation', () => {
  it('restores then releases, and disposes only after the release postcondition is proven', async () => {
    const order: string[] = [];
    const p = ports({
      restore: vi.fn(() => order.push('restore')),
      release: vi.fn((_token, restorationHolds, onReleased) => {
        order.push('release');
        expect(restorationHolds()).toBe(true);
        expect(order).toEqual(['restore', 'release']);
        onReleased();
      }),
      disposeTransient: vi.fn(() => order.push('dispose')),
    });
    await expect(runTransientDocumentIsolation('lease', p)).resolves.toBe('done');
    expect(order).toEqual(['restore', 'release', 'dispose']);
    expect(p.quarantine).not.toHaveBeenCalled();
    expect(p.disposeTransient).toHaveBeenCalledOnce();
  });
  it('restores and releases after a work failure before surfacing that exact failure', async () => {
    const failure = new Error('work'); const p = ports({ work: vi.fn(async () => { throw failure; }) });
    await expect(runTransientDocumentIsolation('lease', p)).rejects.toBe(failure);
    expect(p.restore).toHaveBeenCalledWith('token');
    expect(p.release).toHaveBeenCalledOnce();
    expect(p.disposeTransient).toHaveBeenCalledOnce();
    expect(p.finish).toHaveBeenCalledOnce();
  });
  it('surfaces a work rejection that carries no reason instead of resolving as success', async () => {
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- a reasonless rejection is the case under test
    const p = ports({ work: vi.fn(() => Promise.reject()) });
    await expect(runTransientDocumentIsolation('lease', p)).rejects.toBeUndefined();
    expect(p.release).toHaveBeenCalledOnce();
    expect(p.finish).toHaveBeenCalledOnce();
  });
  it('quarantines and never disposes when release rejects its restoration proof', async () => {
    const releaseFailure = new Error('restoration proof failed');
    const p = ports({
      release: vi.fn(() => { throw releaseFailure; }),
    });
    await expect(runTransientDocumentIsolation('lease', p)).rejects.toBeInstanceOf(TransientIsolationCleanupError);
    expect(p.quarantine).toHaveBeenCalledWith('token', 'restore-integrity-failed');
    expect(p.release).toHaveBeenCalledOnce();
    expect(p.disposeTransient).not.toHaveBeenCalled();
    expect(p.finish).toHaveBeenCalledOnce();
  });
  it('aggregates cleanup failures, retains the exact work failure, and finishes exactly once', async () => {
    const workFailure = new Error('work');
    const clearFailure = new Error('clear');
    const restoreFailure = new Error('restore');
    const quarantineFailure = new Error('quarantine');
    const finishFailure = new Error('finish');
    const p = ports({
      work: vi.fn(async () => { throw workFailure; }),
      clearLease: vi.fn(() => { throw clearFailure; }),
      restore: vi.fn(() => { throw restoreFailure; }),
      quarantine: vi.fn(() => { throw quarantineFailure; }),
      finish: vi.fn(() => { throw finishFailure; }),
    });

    await expect(runTransientDocumentIsolation('lease', p)).rejects.toMatchObject({
      name: 'TransientIsolationCleanupError',
      errors: [workFailure, clearFailure, restoreFailure, quarantineFailure, finishFailure],
    });
    expect(p.publishLease).toHaveBeenCalledWith('lease', 'token');
    expect(p.assertActive).toHaveBeenCalledOnce();
    expect(p.release).not.toHaveBeenCalled();
    expect(p.disposeTransient).not.toHaveBeenCalled();
    expect(p.finish).toHaveBeenCalledOnce();
  });
});
