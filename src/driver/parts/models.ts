/**
 * Read-only status of the on-device models an agent waits on, from the page-side progress
 * state the app already keeps. Never starts a load, opens a worker or reads a cache: the
 * only imports are the two progress modules the status bar and composer read.
 *
 * What is observable today: a first-use download in progress. A cached, loaded or failed
 * model leaves no page-side state, so those read `'unknown'` rather than a guess.
 */
import { readAskAreaSelectorDownload } from '@/ui/automation/agentRun/creative/partner/area/askAreaSelectorDownload';
import { currentObjectModelDownload } from '@/lib/segmentation/objectModelDownload';

import type { ModelState } from '@/driver/driverApi';

/**
 * - `objectFinder`: Ask's Point object finder (the prompt segmentation model).
 * - `subjectCutout`: the salient object model behind subject cutouts.
 * - `catalogueLook`: the catalogue look model; the same salient object model and download as `subjectCutout`.
 */
export const DRIVER_MODEL_IDS = ['objectFinder', 'subjectCutout', 'catalogueLook'] as const;
export type DriverModelId = (typeof DRIVER_MODEL_IDS)[number];

export interface ModelSources {
  /** The object finder's first-use download, or null when none is running. */
  readonly objectFinderDownload: () => unknown;
  /** The salient object model's first-use download, or null when none is running. */
  readonly objectModelDownload: () => unknown;
}

export const APP_MODEL_SOURCES: ModelSources = {
  objectFinderDownload: readAskAreaSelectorDownload,
  objectModelDownload: currentObjectModelDownload,
};

const state = (download: unknown): ModelState => (download ? 'downloading' : 'unknown');

export function readModels(sources: ModelSources = APP_MODEL_SOURCES): Readonly<Record<DriverModelId, ModelState>> {
  const objectModel = state(sources.objectModelDownload());
  return Object.freeze({
    objectFinder: state(sources.objectFinderDownload()),
    subjectCutout: objectModel,
    catalogueLook: objectModel,
  });
}

export function isDriverModelId(id: string): id is DriverModelId {
  return (DRIVER_MODEL_IDS as readonly string[]).includes(id);
}
