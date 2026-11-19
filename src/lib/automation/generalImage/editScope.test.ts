import { describe, expect, it } from 'vitest';
import {
  isAdmittedImageEditScope,
  parseGeneralImageEditScope,
  parseGeneralImageWholePhotoGrantRequest,
  parseGeneralImageWholePhotoGrantResult,
} from './editScope';

describe('structural editScope contract', () => {
  it('parses region, user-click whole-photo scopes, and whole-photo grant payloads while rejecting malformed values', () => {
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
    expect(parseGeneralImageWholePhotoGrantRequest({
      version: 'general-image-v13',
      taskId: 'task-1',
      turnId: 2,
    })).toEqual({
      version: 'general-image-v13',
      taskId: 'task-1',
      turnId: 2,
    });
    expect(parseGeneralImageWholePhotoGrantResult({
      version: 'general-image-v13',
      taskId: 'task-1',
      turnId: 2,
      grantedBy: 'user-click',
      expiresAt: 123456,
    })).toEqual({
      version: 'general-image-v13',
      taskId: 'task-1',
      turnId: 2,
      grantedBy: 'user-click',
      expiresAt: 123456,
    });

    // Rejects non-user-click grants, missing taskId, negative turnId, or extra keys.
    expect(parseGeneralImageEditScope({ kind: 'whole-photo', taskId: 'task-1', turnId: 0, grantedBy: 'planner' })).toBeNull();
    expect(parseGeneralImageEditScope({ kind: 'whole-photo', taskId: 'task-1', turnId: 0, grantedBy: 'text' })).toBeNull();
    expect(parseGeneralImageEditScope({ kind: 'whole-photo', taskId: '', turnId: 0, grantedBy: 'user-click' })).toBeNull();
    expect(parseGeneralImageEditScope({ kind: 'whole-photo', taskId: 'task-1', turnId: -1, grantedBy: 'user-click' })).toBeNull();
    expect(parseGeneralImageEditScope({ kind: 'region', extra: true })).toBeNull();
    expect(parseGeneralImageWholePhotoGrantRequest({ version: 'general-image-v13', taskId: '', turnId: 0 })).toBeNull();
    expect(parseGeneralImageWholePhotoGrantRequest({ version: 'general-image-v13', taskId: 'task-1', turnId: -1 })).toBeNull();
  });

  it('admits region scope with a mask and unmasked edits ONLY with a worker-held grant (never a forged body claim)', () => {
    expect(isAdmittedImageEditScope({
      taskId: 'task-1',
      intentEpoch: 0,
      hasEffectiveMask: true,
      hasWorkerWholePhotoGrant: false,
      editScope: { kind: 'region' },
    })).toBe(true);

    // Without mask and without worker grant: refused.
    expect(isAdmittedImageEditScope({
      taskId: 'task-1',
      intentEpoch: 0,
      hasEffectiveMask: false,
      hasWorkerWholePhotoGrant: false,
      editScope: undefined,
    })).toBe(false);

    // Forged whole-photo claim in request body without worker grant: refused!
    expect(isAdmittedImageEditScope({
      taskId: 'task-1',
      intentEpoch: 0,
      hasEffectiveMask: false,
      hasWorkerWholePhotoGrant: false,
      editScope: { kind: 'whole-photo', taskId: 'task-1', turnId: 0, grantedBy: 'user-click' },
    })).toBe(false);

    // Whole-photo claim in request body even WITH a worker grant: refused (requests carry NO whole-photo claim)!
    expect(isAdmittedImageEditScope({
      taskId: 'task-1',
      intentEpoch: 0,
      hasEffectiveMask: false,
      hasWorkerWholePhotoGrant: true,
      editScope: { kind: 'whole-photo', taskId: 'task-1', turnId: 0, grantedBy: 'user-click' },
    })).toBe(false);

    // Region scope claimed without an effective mask: refused.
    expect(isAdmittedImageEditScope({
      taskId: 'task-1',
      intentEpoch: 0,
      hasEffectiveMask: false,
      hasWorkerWholePhotoGrant: true,
      editScope: { kind: 'region' },
    })).toBe(false);

    // Worker-held whole-photo grant for THIS exact task with NO scope claim in body: admitted!
    expect(isAdmittedImageEditScope({
      taskId: 'task-1',
      intentEpoch: 2,
      hasEffectiveMask: false,
      hasWorkerWholePhotoGrant: true,
      editScope: undefined,
    })).toBe(true);
  });
});
