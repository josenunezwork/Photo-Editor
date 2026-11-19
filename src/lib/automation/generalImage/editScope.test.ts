import { describe, expect, it } from 'vitest';
import {
  isAdmittedImageEditScope,
  parseGeneralImageEditScope,
} from './editScope';

describe('structural editScope contract', () => {
  it('parses region and user-click whole-photo scopes and rejects malformed scopes', () => {
    expect(parseGeneralImageEditScope({ kind: 'region' })).toEqual({ kind: 'region' });
    expect(parseGeneralImageEditScope({
      kind: 'whole-photo',
      taskId: 'task-1',
      turnId: 0,
      grantedBy: 'user-click',
    })).toEqual({
      kind: 'whole-photo',
      taskId: 'task-1',
      turnId: 0,
      grantedBy: 'user-click',
    });

    // Rejects non-user-click grants, missing taskId, negative turnId, or extra keys.
    expect(parseGeneralImageEditScope({ kind: 'whole-photo', taskId: 'task-1', turnId: 0, grantedBy: 'planner' })).toBeNull();
    expect(parseGeneralImageEditScope({ kind: 'whole-photo', taskId: 'task-1', turnId: 0, grantedBy: 'text' })).toBeNull();
    expect(parseGeneralImageEditScope({ kind: 'whole-photo', taskId: '', turnId: 0, grantedBy: 'user-click' })).toBeNull();
    expect(parseGeneralImageEditScope({ kind: 'whole-photo', taskId: 'task-1', turnId: -1, grantedBy: 'user-click' })).toBeNull();
    expect(parseGeneralImageEditScope({ kind: 'region', extra: true })).toBeNull();
  });

  it('admits region scope when a mask exists and whole-photo only for the exact task and user-click flag', () => {
    expect(isAdmittedImageEditScope({
      taskId: 'task-1',
      intentEpoch: 0,
      hasEffectiveMask: true,
      editScope: { kind: 'region' },
    })).toBe(true);

    // Without mask and without whole-photo flag: refused.
    expect(isAdmittedImageEditScope({
      taskId: 'task-1',
      intentEpoch: 0,
      hasEffectiveMask: false,
      editScope: undefined,
    })).toBe(false);

    // Region scope claimed without an effective mask: refused.
    expect(isAdmittedImageEditScope({
      taskId: 'task-1',
      intentEpoch: 0,
      hasEffectiveMask: false,
      editScope: { kind: 'region' },
    })).toBe(false);

    // Whole-photo flag for THIS exact task and turn <= intentEpoch: admitted.
    expect(isAdmittedImageEditScope({
      taskId: 'task-1',
      intentEpoch: 2,
      hasEffectiveMask: false,
      editScope: { kind: 'whole-photo', taskId: 'task-1', turnId: 1, grantedBy: 'user-click' },
    })).toBe(true);

    // Whole-photo flag from a DIFFERENT task: refused!
    expect(isAdmittedImageEditScope({
      taskId: 'task-2',
      intentEpoch: 0,
      hasEffectiveMask: false,
      editScope: { kind: 'whole-photo', taskId: 'task-1', turnId: 0, grantedBy: 'user-click' },
    })).toBe(false);

    // Whole-photo flag with future turnId > intentEpoch: refused!
    expect(isAdmittedImageEditScope({
      taskId: 'task-1',
      intentEpoch: 0,
      hasEffectiveMask: false,
      editScope: { kind: 'whole-photo', taskId: 'task-1', turnId: 1, grantedBy: 'user-click' },
    })).toBe(false);
  });
});
