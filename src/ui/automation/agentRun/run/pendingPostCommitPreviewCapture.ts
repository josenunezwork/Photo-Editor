import type { Document } from '@/model/Document';

export type PendingPostCommitPreviewCapture = Readonly<{
  document: Document;
  generation: number;
}>;

type LocalReviewRecoveryWitness = Readonly<{
  document: Document;
  revision: number;
}>;

export function pendingPostCommitPreviewCaptureIsCurrent(options: {
  currentGeneration: number;
  currentToken: PendingPostCommitPreviewCapture | null;
  effectDocument: Document | null;
  liveDocument: Document | null;
  recoveryWitness: LocalReviewRecoveryWitness | null;
  token: PendingPostCommitPreviewCapture;
}): boolean {
  const {
    currentGeneration,
    currentToken,
    effectDocument,
    liveDocument,
    recoveryWitness,
    token,
  } = options;
  return (
    currentToken === token &&
    token.document === effectDocument &&
    effectDocument === liveDocument &&
    token.generation === currentGeneration &&
    recoveryWitness?.document === effectDocument &&
    recoveryWitness.revision === token.document.revision
  );
}

export function retireCompletedPostCommitPreviewCapture(
  currentToken: PendingPostCommitPreviewCapture | null,
  completedToken: PendingPostCommitPreviewCapture,
): PendingPostCommitPreviewCapture | null {
  return currentToken === completedToken ? null : currentToken;
}
