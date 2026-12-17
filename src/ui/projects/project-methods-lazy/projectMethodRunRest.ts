/** Run the Left: the photos a stopped run never reached, offered when Resume is not. Pure; the screen and the host only wire it. */
export interface ProjectMethodRunRestInput {
  readonly terminal: boolean;
  /** The run stopped before every photo finished (not paused, not succeeded). */
  readonly stopped: boolean;
  /** Resume is offered, so running the rest would compete with it. */
  readonly resumable: boolean;
  readonly allowRerun: boolean;
  readonly staleLook: boolean;
  readonly checkingLook: boolean;
  /** Rows that never got a result, in run order. */
  readonly unfinishedRefIds: readonly string[];
  /** True for a photo still in the project. */
  readonly inProject: (refId: string) => boolean;
}

/** The unfinished photos still in the project when the action applies, otherwise an empty list. */
export function projectMethodRunRestIds(input: ProjectMethodRunRestInput): readonly string[] {
  if (!input.terminal || !input.stopped || input.resumable || !input.allowRerun || input.staleLook || input.checkingLook) return [];
  return [...new Set(input.unfinishedRefIds.filter(input.inProject))];
}
