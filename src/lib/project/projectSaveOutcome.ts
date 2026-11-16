/** Delivery observation only; the save Boolean remains the authority for Save and Close. */
export interface ProjectSaveOutcome {
  readonly fileName: string;
  readonly delivery: 'download-requested' | 'download-unconfirmed' | 'on-disk';
  readonly editorCompletion: 'complete' | 'needs-review';
  readonly byteSize?: number;
  readonly savedAt?: number;
  readonly folderName?: string;
  readonly reason?: string;
}

export type ProjectSaveOutcomeObserver = (outcome: Readonly<ProjectSaveOutcome>) => void;
