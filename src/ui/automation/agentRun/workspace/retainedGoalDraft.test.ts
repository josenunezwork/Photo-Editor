import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  captureUnsubmittedGoalOnClose,
  clearUnsubmittedGoal,
  readUnsubmittedGoal,
  registerUnsubmittedGoalCapture,
  retainUnsubmittedGoal,
} from './retainedGoalDraft';

afterEach(() => {
  clearUnsubmittedGoal('photo-a');
  clearUnsubmittedGoal('photo-b');
  clearUnsubmittedGoal(null);
});

describe('retained Agent Run goal', () => {
  it('keeps exact unfinished words in memory under their source identity', () => {
    retainUnsubmittedGoal('photo-a', '  Warm the portrait.  ');
    expect(readUnsubmittedGoal('photo-a')).toBe('  Warm the portrait.  ');
    expect(readUnsubmittedGoal('photo-b')).toBeNull();
    expect(readUnsubmittedGoal(null)).toBeNull();
    clearUnsubmittedGoal('photo-a');
    expect(readUnsubmittedGoal('photo-a')).toBeNull();
  });

  it('captures only through the mounted workspace callback', () => {
    const capture = vi.fn();
    const unregister = registerUnsubmittedGoalCapture(capture);
    captureUnsubmittedGoalOnClose();
    expect(capture).toHaveBeenCalledTimes(1);
    unregister();
    captureUnsubmittedGoalOnClose();
    expect(capture).toHaveBeenCalledTimes(1);
  });

  it('does not silently discard an older draft after visiting many documents', () => {
    for (let index = 0; index < 12; index += 1) {
      retainUnsubmittedGoal(`visited-${index}`, `Draft ${index}`);
    }
    expect(readUnsubmittedGoal('visited-0')).toBe('Draft 0');
    for (let index = 0; index < 12; index += 1) clearUnsubmittedGoal(`visited-${index}`);
  });
});
