import { useMemo, useSyncExternalStore } from 'react';

import type { LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { existingSampleProject } from '@/ui/hub/hubSampleExisting';
import type { CatalogueStageName } from './catalogue-flow/catalogueStage';

/**
 * The sample project's two quiet lines, one at a time, in the band's own panel: see the drafts together, then
 * try it with your own photos. Each is remembered per device once done or dismissed, and never comes back.
 */
export const SAMPLE_TOUR_STORAGE_KEY = 'gimpshop:sampleTour';

export type SampleTourStep = 'review' | 'own-photos';

const listeners = new Set<() => void>();

/** Storage that is missing or throws reads as done, so a line that cannot be put away is never shown. */
function readDone(): string {
  try {
    return localStorage.getItem(SAMPLE_TOUR_STORAGE_KEY) ?? '';
  } catch {
    return 'review own-photos';
  }
}

export function finishSampleTourStep(step: SampleTourStep): void {
  const done = readDone().split(' ').filter(Boolean);
  if (done.includes(step)) return;
  try {
    localStorage.setItem(SAMPLE_TOUR_STORAGE_KEY, [...done, step].join(' '));
  } catch {
    // Best effort: without storage the lines stay hidden.
  }
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export interface SampleTourHintView {
  readonly step: SampleTourStep;
  /** The drafts are still being made: the line says so in the seat the offer takes, so the photos do not move. */
  readonly making: boolean;
}

/** `lookRunning` is a live look run; an export or an import also reads `running` and gets no line. */
export function sampleTourHint({ sample, onlyProject, stage, lookRunning, done }: {
  sample: boolean; onlyProject: boolean; stage: CatalogueStageName | null; lookRunning: boolean; done: string;
}): SampleTourHintView | null {
  if (!sample) return null;
  const open = (step: SampleTourStep) => !done.split(' ').includes(step);
  if (stage === 'running' && lookRunning && open('review')) return { step: 'review', making: true };
  if (stage === 'ready' && open('review')) return { step: 'review', making: false };
  // Someone with a project of their own already knows the way.
  if (stage === 'delivered' && onlyProject && open('own-photos')) return { step: 'own-photos', making: false };
  return null;
}

export function useSampleTourHint(project: LibraryProject, stage: CatalogueStageName | null, lookRunning: boolean): SampleTourHintView | null {
  const done = useSyncExternalStore(subscribe, readDone);
  const onlyProject = useLibraryStore(state => state.projects.every(entry => entry.id === project.id || entry.deletedAt !== undefined));
  const sample = useMemo(() => existingSampleProject([project]) !== null, [project]);
  return sampleTourHint({ sample, onlyProject, stage, lookRunning, done });
}
