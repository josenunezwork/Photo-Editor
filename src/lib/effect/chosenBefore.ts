import { createStore } from 'zustand/vanilla';

import type { Command } from '@/state/history';

/** A step of History a person chose as Before, as a picture of the photo at that step. */
export interface ChosenBefore {
  readonly documentId: string;
  /** The step itself; null for the state History starts from. */
  readonly step: Command | null;
  readonly label: string;
  readonly width: number;
  readonly height: number;
  readonly picture: HTMLCanvasElement;
}

/** One at a time: a second choice, or going back to the opened photo, lets the picture go. Without React: a worker reaches this file through the comparison rules. */
export const chosenBefore = createStore<{ chosen: ChosenBefore | null }>(() => ({ chosen: null }));

export const chosenBeforeOf = (documentId: string | undefined): ChosenBefore | null => {
  const { chosen } = chosenBefore.getState();
  return chosen?.documentId === documentId ? chosen : null;
};
