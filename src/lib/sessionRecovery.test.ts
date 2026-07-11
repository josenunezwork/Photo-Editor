import { describe, expect, it } from 'vitest';

import {
  clearRecoverySession,
  loadRecoverySession,
  recoveryAgeLabel,
  recoverySummary,
  saveRecoverySession,
} from './sessionRecovery';

describe('recoverySummary', () => {
  it('formats name, size, and pluralized layer count', () => {
    expect(recoverySummary({ name: 'Poster', width: 1600, height: 1000, layerCount: 7, savedAt: 0 })).toBe(
      'Poster · 1600 × 1000 · 7 layers',
    );
  });

  it('singularizes one layer and falls back the name', () => {
    expect(recoverySummary({ name: '  ', width: 800, height: 600, layerCount: 1, savedAt: 0 })).toBe(
      'Untitled · 800 × 600 · 1 layer',
    );
  });
});

describe('recoveryAgeLabel', () => {
  const base = 1_000_000_000_000;

  it('reads "just now" under 45s', () => {
    expect(recoveryAgeLabel(base, base + 10_000)).toBe('just now');
  });

  it('reads minutes', () => {
    expect(recoveryAgeLabel(base, base + 3 * 60_000)).toBe('3 min ago');
    expect(recoveryAgeLabel(base, base + 60_000)).toBe('1 min ago');
  });

  it('reads hours', () => {
    expect(recoveryAgeLabel(base, base + 2 * 3_600_000)).toBe('2 hr ago');
  });

  it('reads days', () => {
    expect(recoveryAgeLabel(base, base + 3 * 86_400_000)).toBe('3 days ago');
  });

  it('never goes negative for a future timestamp', () => {
    expect(recoveryAgeLabel(base + 5000, base)).toBe('just now');
  });
});

describe('IndexedDB guards (no IDB in node test env)', () => {
  it('save/clear no-op and load returns null when IndexedDB is unavailable', async () => {
    await expect(saveRecoverySession(new Uint8Array([1, 2, 3]), { name: 'x', width: 1, height: 1, layerCount: 1, savedAt: 0 })).resolves.toBeUndefined();
    await expect(loadRecoverySession()).resolves.toBeNull();
    await expect(clearRecoverySession()).resolves.toBeUndefined();
  });
});
