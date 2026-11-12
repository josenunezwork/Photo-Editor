import { describe, expect, it } from 'vitest';

import { removedWorkerFlagMessage } from './removedWorkerFlags';

describe('removed worker flags', () => {
  it.each(['--sam-python', '--sam-checkpoint', '--sam-code-root'])('names the SAM 3.1 replacement for %s', flag => {
    const message = removedWorkerFlagMessage(['--origin', 'http://127.0.0.1:5173', flag, '/absolute/path']);
    expect(message).toContain('--sam31-python');
    expect(message?.split(/(?<=[.!?])\s/)).toHaveLength(1);
  });

  it('says the intermediate-image flag has no replacement', () => {
    expect(removedWorkerFlagMessage(['--intermediate-stage-bytes', '1024'])).toMatch(/removed/);
    expect(removedWorkerFlagMessage(['--intermediate-stage-bytes=1024'])).toMatch(/removed/);
  });

  it('accepts current flags, including the SAM 3.1 group, and ignores flag-like values', () => {
    expect(removedWorkerFlagMessage(['--sam31-python', '/p', '--sam31-checkpoint', '/c', '--sam31-code-root', '/r', '--origin', 'http://127.0.0.1:5173'])).toBeNull();
    expect(removedWorkerFlagMessage(['--toString', '--constructor'])).toBeNull();
  });
});
