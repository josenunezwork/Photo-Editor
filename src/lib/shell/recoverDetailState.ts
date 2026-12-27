import { create } from 'zustand';

import type { PhotoBlur } from '@/lib/photoBlurShape';

export interface RepeatRecoverDetailStep {
  readonly blur: PhotoBlur;
  readonly amount: number;
  readonly strength: number;
}

export interface RecoverDetailRepeatingWork {
  readonly cancel: () => void;
}

/** How often Filter ▸ Sharp and Soft ▸ Recover Detail… was chosen: 0 until first use, so its window and math load lazily. */
export const useRecoverDetailRequests = create<{
  readonly requests: number;
  readonly repeating: RecoverDetailRepeatingWork | null;
}>(() => ({ requests: 0, repeating: null }));

export const openRecoverDetail = (): void => {
  useRecoverDetailRequests.setState(({ requests }) => ({ requests: requests + 1 }));
};

export const setRecoverDetailRepeating = (repeating: RecoverDetailRepeatingWork | null): void => {
  useRecoverDetailRequests.setState({ repeating });
};

let repeatRunner: ((step: RepeatRecoverDetailStep) => void) | null = null;

export function registerRecoverDetailRepeat(runner: (step: RepeatRecoverDetailStep) => void): () => void {
  repeatRunner = runner;
  return () => { if (repeatRunner === runner) repeatRunner = null; };
}

export function requestRepeatRecoverDetail(step: RepeatRecoverDetailStep): boolean {
  if (!repeatRunner) return false;
  repeatRunner(step);
  return true;
}
