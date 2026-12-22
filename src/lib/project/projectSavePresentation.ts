import type { ProjectSaveOutcome } from './projectSaveOutcome';

/** Scalar observations only; native Save retains all file and document authority. */
export interface ProjectSaveDestination {
  readonly tabId: string;
  readonly documentId: string | null;
  readonly documentEpoch: number;
  readonly kind: 'no-document' | 'opened-file' | 'download' | 'correspondence-review';
  readonly fileName: string | null;
  readonly openedFileName: string | null;
}

export interface ProjectSaveAttempt {
  readonly destination: Readonly<ProjectSaveDestination>;
  readonly documentRevision: number;
  readonly pending: boolean;
  readonly nativeResult: boolean | null;
  readonly rejected: boolean;
  readonly refusal: string | null;
  readonly outcome: Readonly<ProjectSaveOutcome> | null;
  /** True while the document is as it was when this save began. A revision alone repeats after Undo and a different edit. */
  readonly documentIsUnchanged?: () => boolean;
}

// Presentation copies never retain an unbounded observer reason or filename.
export function projectSavePresentationText(text: string, limit = 1024): string {
  return text.length <= limit ? text : text.slice(0, limit - 1) + '…';
}

export function projectSavePresentationOutcome(outcome: Readonly<ProjectSaveOutcome>): Readonly<ProjectSaveOutcome> {
  return Object.freeze({
    fileName: projectSavePresentationText(outcome.fileName),
    delivery: outcome.delivery,
    editorCompletion: outcome.editorCompletion,
    ...(outcome.byteSize === undefined ? {} : { byteSize: outcome.byteSize }),
    ...(outcome.savedAt === undefined ? {} : { savedAt: outcome.savedAt }),
    ...(outcome.folderName === undefined ? {} : { folderName: projectSavePresentationText(outcome.folderName) }),
    ...(outcome.reason === undefined ? {} : { reason: projectSavePresentationText(outcome.reason, 2048) }),
  });
}
