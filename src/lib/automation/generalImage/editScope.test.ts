import { describe, expect, it } from 'vitest';
import {
  createGeneralImageLocalProgramKeepScope,
  extractGeneralImageWholePhotoFlag,
  isAdmittedImageEditScope,
  isGeneralImageWholePhotoFlag,
  parseGeneralImageEditScope,
  parseGeneralImageWholePhotoGrantRequest,
  parseGeneralImageWholePhotoGrantResult,
  verifyGeneralImageLocalProgramKeepScope,
  type GeneralImageLocalProgramKeepConditions,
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

  it('produces keep-local-program scope only when all local-program conditions hold and re-checks them at commit time', () => {
    const validConditions: GeneralImageLocalProgramKeepConditions = {
      hasComposition: false,
      isPaidImageCandidate: false,
      isGenerativeDerived: false,
      editScope: undefined,
      hasEffectiveMask: false,
      program: 'def edit(images, context): return images["source"]',
      taskId: 'task-local-1',
      currentTaskId: 'task-local-1',
      intentRevision: 2,
      currentIntentRevision: 2,
    };

    const scope = createGeneralImageLocalProgramKeepScope(validConditions);
    expect(scope).toEqual({
      taskId: 'task-local-1',
      turnId: 2,
      grantedBy: 'keep-local-program',
    });

    // Separate scope kind: never satisfies image-model / user-click whole-photo guards.
    expect(isGeneralImageWholePhotoFlag(scope)).toBe(false);
    expect(parseGeneralImageEditScope({ kind: 'whole-photo', taskId: 'task-local-1', turnId: 2, grantedBy: 'keep-local-program' })).toBeNull();
    expect(parseGeneralImageWholePhotoGrantResult({ version: 'general-image-v13', taskId: 'task-local-1', turnId: 2, grantedBy: 'keep-local-program', expiresAt: 123456 })).toBeNull();
    expect(extractGeneralImageWholePhotoFlag({ kind: 'whole-photo', taskId: 'task-1', turnId: 0, grantedBy: 'user-click' })).toEqual({
      taskId: 'task-1',
      turnId: 0,
      grantedBy: 'user-click',
    });

    // Every single failing condition prevents creation AND fails commit-time verification.
    const invalidCases: GeneralImageLocalProgramKeepConditions[] = [
      { ...validConditions, hasComposition: true },
      { ...validConditions, isPaidImageCandidate: true },
      { ...validConditions, isGenerativeDerived: true },
      { ...validConditions, editScope: { kind: 'region' } },
      { ...validConditions, editScope: { kind: 'whole-photo', taskId: 'task-local-1', turnId: 2, grantedBy: 'user-click' } },
      { ...validConditions, hasEffectiveMask: true },
      { ...validConditions, program: null },
      { ...validConditions, program: '   ' },
      { ...validConditions, taskId: null },
      { ...validConditions, currentTaskId: 'task-other' },
      { ...validConditions, intentRevision: 1 },
      { ...validConditions, currentIntentRevision: 3 },
    ];
    for (const bad of invalidCases) {
      expect(createGeneralImageLocalProgramKeepScope(bad)).toBeNull();
      // Even a legitimately produced scope is refused when re-checked against violating conditions.
      expect(verifyGeneralImageLocalProgramKeepScope(scope, bad)).toBe(false);
    }

    // Valid scope + matching conditions passes commit-time verification.
    expect(verifyGeneralImageLocalProgramKeepScope(scope, validConditions)).toBe(true);
    // Flag alone (missing conditions) is never trusted.
    expect(verifyGeneralImageLocalProgramKeepScope(scope, null)).toBe(false);
    expect(verifyGeneralImageLocalProgramKeepScope(scope, undefined)).toBe(false);
    // Forged plain literal object not minted by createGeneralImageLocalProgramKeepScope is refused.
    expect(verifyGeneralImageLocalProgramKeepScope(
      { taskId: 'task-local-1', turnId: 2, grantedBy: 'keep-local-program' },
      validConditions,
    )).toBe(false);
  });
});
