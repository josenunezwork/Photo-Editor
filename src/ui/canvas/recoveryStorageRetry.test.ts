import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { autosaveUnprotectedTabsSnapshot, reportAutosaveOutcome, resetAutosaveProtection } from '@/lib/platform/autosaveStatus';
import { createRecoveryStorageRetry } from './recoveryStorageRetry';

describe('autosave retry after a recovery copy is deleted', () => {
  beforeEach(() => { vi.useFakeTimers(); resetAutosaveProtection(); });
  afterEach(() => { vi.useRealTimers(); resetAutosaveProtection(); });

  it('tries once per deletion for every document storage refused, and never loops on another refusal', () => {
    reportAutosaveOutcome('first', 'quota', 'First');
    reportAutosaveOutcome('second', 'quota', 'Second');
    const write = vi.fn(() => {
      reportAutosaveOutcome('first', 'saved', 'First');
      reportAutosaveOutcome('second', 'quota', 'Second');
    });
    const retry = createRecoveryStorageRetry({ deferMs: () => 0, write });
    retry.request();
    vi.advanceTimersByTime(600_000);
    expect(write).toHaveBeenCalledTimes(1);
    // Only a stored copy clears a warning.
    expect(autosaveUnprotectedTabsSnapshot().map((entry) => entry.tabId)).toEqual(['second']);
    retry.request();
    vi.advanceTimersByTime(600_000);
    expect(write).toHaveBeenCalledTimes(2);
  });

  it('writes nothing when no document was refused for storage', () => {
    reportAutosaveOutcome('huge', 'limit', 'Huge');
    const write = vi.fn();
    createRecoveryStorageRetry({ deferMs: () => 0, write }).request();
    vi.advanceTimersByTime(60_000);
    expect(write).not.toHaveBeenCalled();
  });

  it('waits for a stroke or pan to end, then tries, unless an edit already saved the work', () => {
    reportAutosaveOutcome('first', 'quota', 'First');
    let busy = true;
    const write = vi.fn();
    const retry = createRecoveryStorageRetry({ deferMs: () => (busy ? 250 : 0), write });
    retry.request();
    vi.advanceTimersByTime(5_000);
    expect(write).not.toHaveBeenCalled();
    busy = false;
    vi.advanceTimersByTime(250);
    expect(write).toHaveBeenCalledTimes(1);

    busy = true;
    retry.request();
    vi.advanceTimersByTime(250);
    reportAutosaveOutcome('first', 'saved', 'First');
    busy = false;
    vi.advanceTimersByTime(5_000);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('cancels a waiting try when the editor goes away', () => {
    reportAutosaveOutcome('first', 'quota', 'First');
    const write = vi.fn();
    const retry = createRecoveryStorageRetry({ deferMs: () => 0, write });
    retry.request();
    retry.cancel();
    vi.advanceTimersByTime(60_000);
    expect(write).not.toHaveBeenCalled();
  });
});
