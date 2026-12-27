/** The project grid's filters as named, separately clearable parts: the chips, their counts and the empty message. */
import { projectPhotoQueryActive, type ProjectPhotoQuery } from './projectPhotoQueryModel';
import { PROJECT_PHOTO_QUERY_COPY as COPY } from './projectPhotoQueryCopy';
import { PROJECT_STAGE_LABELS } from './overview/projectOverviewCopy';
import {
  PROJECT_SOURCE_DISCOVERY_COPY, PROJECT_SAVED_SOURCE_LABELS, PROJECT_SNAPSHOT_STRUCTURE_LABELS,
  PROJECT_RECORDED_VERSION_LABELS,
} from './projectSourceDiscoveryCopy';

type QueryPatch = Partial<ProjectPhotoQuery>;

export interface ProjectPhotoActiveFilter {
  readonly key: string;
  readonly label: string;
  /** The change that ends this filter and leaves every other one alone. */
  readonly clear: QueryPatch;
}

export interface ProjectPhotoQuickFilter {
  readonly label: string;
  readonly on: QueryPatch;
  readonly off: QueryPatch;
}

/** The one-click filters at the top of the Filters drawer. */
export const PROJECT_PHOTO_QUICK_FILTERS: readonly ProjectPhotoQuickFilter[] = [
  { label: COPY.needsCheckLook, on: { lookState: 'needs-check' }, off: { lookState: 'any' } },
  { label: COPY.readyLook, on: { lookState: 'ready' }, off: { lookState: 'any' } },
  { label: COPY.keptLook, on: { lookState: 'kept' }, off: { lookState: 'any' } },
  { label: COPY.picks, on: { flag: 'pick' }, off: { flag: 'any' } },
  { label: COPY.rejects, on: { flag: 'reject' }, off: { flag: 'any' } },
  { label: COPY.fourStars, on: { rating: 4 }, off: { rating: 'any' } },
  { label: COPY.unrated, on: { rating: 'unrated' }, off: { rating: 'any' } },
  { label: COPY.under1000, on: { size: 'under-1000' }, off: { size: 'any' } },
];

export function projectPhotoQuickFilterPressed(query: ProjectPhotoQuery, filter: ProjectPhotoQuickFilter): boolean {
  return (Object.keys(filter.on) as (keyof ProjectPhotoQuery)[]).every(key => query[key] === filter.on[key]);
}

const SIZE_LABELS = { 'under-500': COPY.under500, 'under-1000': COPY.under1000, '1000-or-larger': COPY.atLeast1000 } as const;
const SHAPE_LABELS = { square: COPY.square, wide: COPY.wide, tall: COPY.tall } as const;
export const LOOK_LABELS = {
  kept: COPY.keptLook, ready: COPY.readyLook, held: COPY.heldLook, 'needs-check': COPY.needsCheckLook, fixed: COPY.fixedLook,
  none: COPY.noLookYet, 'left-alone': COPY.leftAloneLook, 'usual-choice': COPY.usualChoiceLook, 'changed-since-export': COPY.changedSinceExport,
  'stage-chosen': PROJECT_STAGE_LABELS.chosen, 'stage-edited': PROJECT_STAGE_LABELS.edited, 'stage-checked': PROJECT_STAGE_LABELS.checked,
  'stage-delivered': PROJECT_STAGE_LABELS.delivered, 'stage-blocked': COPY.stageBlocked, 'stage-todo': COPY.stageTodo,
  destination: COPY.destinationPhotos,
} as const;
const FLAG_LABELS = { pick: COPY.picks, reject: COPY.rejects, unflagged: COPY.unflagged } as const;

function datesLabel(query: ProjectPhotoQuery): string {
  if (query.from && query.to) return COPY.dateRange(query.from, query.to);
  if (query.from) return `${COPY.from} ${query.from}`;
  // A half-typed date reads as empty but still narrows the grid, so it needs a name too.
  return query.to ? `${COPY.to} ${query.to}` : COPY.dates;
}

/** Every filter now narrowing the grid, the search first. Empty exactly when `projectPhotoQueryActive` is false. */
export function projectPhotoActiveFilters(query: ProjectPhotoQuery): ProjectPhotoActiveFilter[] {
  const filters: ProjectPhotoActiveFilter[] = [];
  const add = (key: string, label: string, clear: QueryPatch) => { filters.push({ key, label, clear }); };
  const title = query.title.trim();
  if (title) add('title', `“${title}”`, { title: '' });
  if (query.lookState !== 'any') add('lookState', LOOK_LABELS[query.lookState], { lookState: 'any' });
  if (query.flag !== 'any') add('flag', FLAG_LABELS[query.flag], { flag: 'any' });
  if (query.rating !== 'any') add('rating', query.rating === 'unrated' ? COPY.unrated : COPY.starsAndUp(query.rating), { rating: 'any' });
  if (query.size !== 'any') add('size', SIZE_LABELS[query.size], { size: 'any' });
  if (query.shape !== 'any') add('shape', SHAPE_LABELS[query.shape], { shape: 'any' });
  if (query.camera !== 'any') add('camera', query.camera === 'unknown' ? COPY.unknownCamera : query.camera.slice(7), { camera: 'any' });
  if (query.capture !== 'any') add('capture', query.capture === 'known' ? COPY.knownCapture : COPY.unknownCapture, { capture: 'any' });
  if (query.from || query.to || query.fromInvalid || query.toInvalid) {
    add('dates', datesLabel(query), { from: '', to: '', fromInvalid: false, toInvalid: false });
  }
  if (query.source !== 'any') add('source', `${PROJECT_SOURCE_DISCOVERY_COPY.source}: ${PROJECT_SAVED_SOURCE_LABELS[query.source]}`, { source: 'any' });
  if (query.structure !== 'any') {
    add('structure', `${PROJECT_SOURCE_DISCOVERY_COPY.structure}: ${PROJECT_SNAPSHOT_STRUCTURE_LABELS[query.structure]}`, { structure: 'any' });
  }
  if (query.versions !== 'any') add('versions', PROJECT_RECORDED_VERSION_LABELS[query.versions], { versions: 'any' });
  return filters;
}

/** A title search alone names what found nothing; otherwise the sentence lists the filters. */
export function projectPhotoQueryEmptyMessage(query: ProjectPhotoQuery, photosOnly: boolean): string {
  const noun = photosOnly ? 'photos' : 'documents';
  const title = query.title.trim();
  if (title !== '' && !projectPhotoQueryActive({ ...query, title: '' })) return `No ${noun} match “${title}”.`;
  const names = projectPhotoActiveFilters(query).map(filter => filter.label);
  return `No ${noun} match ${names.length === 1 ? 'this filter' : 'these filters together'}: ${names.join(', ')}.`;
}

/**
 * With several filters on and nothing shown, the one whose removal alone brings back the most photos.
 * Null when only one is on (Clear Filters is that same act) or when no single one is to blame.
 */
export function projectPhotoHidingFilter(query: ProjectPhotoQuery, count: (query: ProjectPhotoQuery) => number):
  { readonly filter: ProjectPhotoActiveFilter; readonly photos: number } | null {
  const filters = projectPhotoActiveFilters(query);
  if (filters.length < 2) return null;
  let best: { filter: ProjectPhotoActiveFilter; photos: number } | null = null;
  for (const filter of filters) {
    const photos = count({ ...query, ...filter.clear });
    if (photos > (best?.photos ?? 0)) best = { filter, photos };
  }
  return best;
}
