import { describe, expect, it, vi } from 'vitest';

import { eyeDropperSupported, isEyeDropperAbort, pickScreenColor } from './eyeDropper';

function windowWith(hex: string | Error) {
  return {
    EyeDropper: class {
      open() {
        return hex instanceof Error ? Promise.reject(hex) : Promise.resolve({ sRGBHex: hex });
      }
    },
  };
}

describe('eyeDropperSupported', () => {
  it('is false when the API is absent', () => {
    expect(eyeDropperSupported({})).toBe(false);
  });

  it('is true when the constructor exists', () => {
    expect(eyeDropperSupported(windowWith('#123456'))).toBe(true);
  });
});

describe('pickScreenColor', () => {
  it('returns null when the API is unsupported', async () => {
    expect(await pickScreenColor({})).toBeNull();
  });

  it('resolves to the picked sRGB hex', async () => {
    expect(await pickScreenColor(windowWith('#0af0be'))).toBe('#0af0be');
  });

  it('propagates the picker rejection so callers can distinguish cancel from error', async () => {
    const abort = new Error('user aborted');
    abort.name = 'AbortError';
    await expect(pickScreenColor(windowWith(abort))).rejects.toThrow('user aborted');
  });

  it('actually invokes open() exactly once', async () => {
    const open = vi.fn().mockResolvedValue({ sRGBHex: '#ffffff' });
    const win = { EyeDropper: class { open = open; } };
    await pickScreenColor(win);
    expect(open).toHaveBeenCalledTimes(1);
  });
});

describe('isEyeDropperAbort', () => {
  it('recognizes the AbortError cancel case', () => {
    const abort = new Error('x');
    abort.name = 'AbortError';
    expect(isEyeDropperAbort(abort)).toBe(true);
  });

  it('is false for other errors and non-errors', () => {
    expect(isEyeDropperAbort(new Error('boom'))).toBe(false);
    expect(isEyeDropperAbort('nope')).toBe(false);
  });
});
