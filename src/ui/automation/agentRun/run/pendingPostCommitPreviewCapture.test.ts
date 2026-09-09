import { describe, expect, it } from 'vitest';

import { createBlankDocument } from '@/model/Document';

import {
  pendingPostCommitPreviewCaptureIsCurrent,
  retireCompletedPostCommitPreviewCapture,
  type PendingPostCommitPreviewCapture,
} from './pendingPostCommitPreviewCapture';

function fixture() {
  const document = createBlankDocument(32, 32, 'Post-commit preview');
  const token: PendingPostCommitPreviewCapture = Object.freeze({
    document,
    generation: 7,
  });
  return {
    currentGeneration: token.generation,
    currentToken: token,
    effectDocument: document,
    liveDocument: document,
    recoveryWitness: Object.freeze({
      document,
      revision: document.revision,
    }),
    token,
  };
}

describe('pending post-commit preview capture', () => {
  it('retains the exact current successor and recovery witness', () => {
    const exact = fixture();
    expect(pendingPostCommitPreviewCaptureIsCurrent(exact)).toBe(true);
  });

  it('refuses a same-revision document substitution', () => {
    const exact = fixture();
    const substituted = { ...exact.token.document };
    expect(
      pendingPostCommitPreviewCaptureIsCurrent({
        ...exact,
        effectDocument: substituted,
        liveDocument: substituted,
      }),
    ).toBe(false);
  });

  it('refuses invalidated generation, token, or recovery bindings', () => {
    const exact = fixture();
    expect(
      pendingPostCommitPreviewCaptureIsCurrent({
        ...exact,
        currentGeneration: exact.currentGeneration + 1,
      }),
    ).toBe(false);
    const supersedingToken: PendingPostCommitPreviewCapture = Object.freeze({
      document: exact.token.document,
      generation: exact.token.generation + 1,
    });
    expect(
      pendingPostCommitPreviewCaptureIsCurrent({
        ...exact,
        currentToken: supersedingToken,
      }),
    ).toBe(false);
    expect(
      pendingPostCommitPreviewCaptureIsCurrent({
        ...exact,
        recoveryWitness: null,
      }),
    ).toBe(false);
  });

  it('lets only the completing invocation retire its token', () => {
    const exact = fixture();
    const newer: PendingPostCommitPreviewCapture = Object.freeze({
      document: exact.token.document,
      generation: exact.token.generation + 1,
    });

    expect(
      retireCompletedPostCommitPreviewCapture(exact.token, exact.token),
    ).toBeNull();
    expect(retireCompletedPostCommitPreviewCapture(newer, exact.token)).toBe(newer);
  });
});
