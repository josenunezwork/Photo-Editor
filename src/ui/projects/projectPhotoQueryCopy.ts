import { countNoun } from '@/lib/shell/copyFormat';
import { projectPhotoQueryActive, type ProjectPhotoQuery } from './projectPhotoQueryModel';
import {
  PROJECT_SOURCE_DISCOVERY_COPY, PROJECT_SAVED_SOURCE_LABELS, PROJECT_SNAPSHOT_STRUCTURE_LABELS,
  PROJECT_RECORDED_VERSION_LABELS,
} from './projectSourceDiscoveryCopy';

export const PROJECT_PHOTO_QUERY_COPY = {
  titleLabel: 'Find by name', titlePlaceholder: 'Find a photo in this project…',
  photoTitlePlaceholder: 'Find a photo…',
  filters: 'Filters', clear: 'Clear Filters', group: 'Project photo filters',
  quickFilters: 'Common photo filters', moreFilters: 'More Filters',
  picks: 'Picks', rejects: 'Rejects', fourStars: '4★ & Up',
  size: 'Size', anySize: 'Any size', under500: 'Smaller than 500 px', under1000: 'Smaller than 1000 px', atLeast1000: '1000 px or larger',
  shape: 'Shape', anyShape: 'Any shape', square: 'Square', wide: 'Wide', tall: 'Tall',
  lookState: 'Look', anyLookState: 'Any', keptLook: 'Kept', readyLook: 'Ready', heldLook: 'Held or set aside', needsCheckLook: 'Needs you', fixedLook: 'Fixed', noLookYet: 'No look yet', leftAloneLook: 'Left alone', usualChoiceLook: 'Your usual choice', changedSinceExport: 'Changed since last export',
  flag: 'Flag', rating: 'Rating', camera: 'Camera', capture: 'Capture Date',
  from: 'From', to: 'To', anyFlag: 'Any flag', pick: 'Pick', reject: 'Reject', unflagged: 'Unflagged',
  anyRating: 'Any rating', unrated: 'Unrated', anyCamera: 'Any camera', unknownCamera: 'Unknown camera',
  anyCapture: 'Any capture date', knownCapture: 'Known capture date', unknownCapture: 'Unknown capture date',
  /** The three sentences that name what is shown take `photosOnly`, as the empty message does: a photos-only project says photos. */
  dateHelp: (photosOnly = false) => `Dates include both local calendar days. A date range excludes ${photosOnly ? 'photos' : 'documents'} with an unknown capture date.`,
  metadataHelp: (photosOnly = false) => `Unrated and unflagged describe stored metadata; they do not mean a ${photosOnly ? 'photo' : 'document'} has never been reviewed.`,
  invalidDates: (photosOnly = false) => `Enter valid dates to show matching ${photosOnly ? 'photos' : 'documents'}.`,
  invertedDates: 'The From date must be on or before the To date.',
  empty: 'No photos match these filters.',
  /** Keeps the name search and drops the filters that hid its matches. */
  showHiddenMatches: (count: number) => count === 1 ? 'Show It' : `Show All ${count.toString()}`,
  removeRejects: 'Remove All Rejected from Project',
  removeRejectsScope: 'Remove all rejected from project, including those hidden by filters',
  removeRejectsHelp: 'Removes everything flagged Reject from this project, including what the filters hide.',
  exportShown: 'Export shown', exportPicks: 'Export picks',
  /** The filtered-grid buttons open the export dialog, so they carry the ellipsis; the plain forms stay as that dialog's scope line. */
  exportShownButton: 'Export Shown…', exportPicksButton: 'Export Picks…',
} as const;

/** A title search alone names what found nothing; any other filter keeps the general sentence. */
export function projectPhotoQueryEmptyMessage(query: ProjectPhotoQuery, photosOnly: boolean): string {
  const noun = photosOnly ? 'photos' : 'documents';
  const title = query.title.trim();
  const titleOnly = title !== '' && !projectPhotoQueryActive({ ...query, title: '' });
  return titleOnly ? `No ${noun} match “${title}”.` : `No ${noun} match these filters.`;
}

/** Under an empty result whose other filters hide photos the name search found. */
export function projectPhotoHiddenMatches(count: number, title: string, photosOnly: boolean): string {
  return `${countNoun(count, photosOnly ? 'photo' : 'document')} ${count === 1 ? 'matches' : 'match'} “${title.trim()}” without the filters.`;
}

export function projectPhotoShownCount(shown: number, total: number): string {
  return shown < total ? `${shown.toString()} of ${total.toString()} shown` : '';
}

export function projectPhotoMinimumRating(rating: number): string {
  return `At least ${countNoun(rating, 'star')}`;
}

export function projectPhotoFilterSummary(query: ProjectPhotoQuery): string {
  const copy = PROJECT_PHOTO_QUERY_COPY;
  const parts: string[] = [];
  if (query.title.trim()) parts.push(`Name contains “${query.title.trim()}”`);
  if (query.size !== 'any') {
    parts.push(`${copy.size}: ${query.size === 'under-500' ? copy.under500 : query.size === 'under-1000' ? copy.under1000 : copy.atLeast1000}`);
  }
  if (query.shape !== 'any') {
    parts.push(`${copy.shape}: ${query.shape === 'square' ? copy.square : query.shape === 'wide' ? copy.wide : copy.tall}`);
  }
  if (query.lookState !== 'any') {
    if (query.lookState === 'changed-since-export') {
      parts.push(copy.changedSinceExport);
    } else {
      const label = query.lookState === 'kept' ? copy.keptLook : query.lookState === 'ready' ? copy.readyLook
        : query.lookState === 'held' ? copy.heldLook : query.lookState === 'needs-check' ? copy.needsCheckLook : query.lookState === 'fixed' ? copy.fixedLook
          : query.lookState === 'left-alone' ? copy.leftAloneLook : query.lookState === 'usual-choice' ? copy.usualChoiceLook : copy.noLookYet;
      parts.push(`${copy.lookState}: ${label}`);
    }
  }
  if (query.flag !== 'any') parts.push(query.flag === 'pick' ? copy.pick : query.flag === 'reject' ? copy.reject : copy.unflagged);
  if (query.rating !== 'any') parts.push(query.rating === 'unrated' ? copy.unrated : projectPhotoMinimumRating(query.rating));
  if (query.camera !== 'any') parts.push(query.camera === 'unknown' ? copy.unknownCamera : `Camera: “${query.camera.slice(7)}”`);
  if (query.capture !== 'any') parts.push(query.capture === 'known' ? copy.knownCapture : copy.unknownCapture);
  if (query.from) parts.push(`From ${query.from}`);
  if (query.to) parts.push(`To ${query.to}`);
  if (query.source !== 'any') parts.push(`${PROJECT_SOURCE_DISCOVERY_COPY.source}: ${PROJECT_SAVED_SOURCE_LABELS[query.source]}`);
  if (query.structure !== 'any') parts.push(`${PROJECT_SOURCE_DISCOVERY_COPY.structure}: ${PROJECT_SNAPSHOT_STRUCTURE_LABELS[query.structure]}`);
  if (query.versions !== 'any') parts.push(PROJECT_RECORDED_VERSION_LABELS[query.versions]);
  return parts.join(' · ');
}

export function projectPhotoCullTooltip(active: boolean, shown: number, photosOnly = false): string {
  return `Go through the ${active ? `${countNoun(shown, photosOnly ? 'photo' : 'document')} shown` : 'photos'} one by one: pick, reject or rate`;
}

export function projectPhotoRemoveRejectsBody(project: string, count: number): string {
  return `Remove all ${countNoun(count, 'rejected document')} from “${project}”, including those hidden by filters? Snapshot documents have their stored pixels deleted; linked files stay on your device.`;
}
