import { photoRemovalConsequence } from './projectDeleteCopy';
import type { LibraryProject } from '@/lib/library/types';
import { countNoun } from '@/lib/shell/copyFormat';

const starsAndUp = (rating: number) => `${rating.toString()}★ & Up`;

export const PROJECT_PHOTO_QUERY_COPY = {
  titleLabel: 'Find by name', titlePlaceholder: 'Find a photo in this project…',
  photoTitlePlaceholder: 'Find a photo…',
  filters: 'Filters', clear: 'Clear Filters', group: 'Project photo filters',
  quickFilters: 'Common photo filters', moreFilters: 'More Filters',
  picks: 'Picks', rejects: 'Rejects', fourStars: starsAndUp(4), starsAndUp,
  /** Filters now on, each a chip that clears itself. */
  activeFilters: 'Filters on', clearOne: (label: string) => `Clear ${label}`,
  dates: 'Dates', dateRange: (from: string, to: string) => `${from} to ${to}`,
  hiding: (label: string, count: number, photosOnly = false) =>
    `The ${label} filter hides ${countNoun(count, photosOnly ? 'photo' : 'document')}.`,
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
  /** Keeps the name search and drops the filters that hid its matches. */
  showHiddenMatches: (count: number) => count === 1 ? 'Show It' : `Show All ${count.toString()}`,
  removeRejects: 'Remove All Rejected from Project',
  removeRejectsScope: 'Remove all rejected from project, including those hidden by filters',
  removeRejectsHelp: 'Removes everything flagged Reject from this project, including what the filters hide.',
  exportShown: 'Export shown', exportPicks: 'Export picks',
  /** The filtered-grid buttons open the export dialog, so they carry the ellipsis; the plain forms stay as that dialog's scope line. */
  exportShownButton: 'Export Shown…', exportPicksButton: 'Export Picks…',
  exportShownTooltip: (count: number, photosOnly = false) => `Export the ${countNoun(count, photosOnly ? 'photo' : 'document')} shown`,
} as const;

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

export function projectPhotoCullTooltip(active: boolean, shown: number, photosOnly = false): string {
  return `Go through the ${active ? `${countNoun(shown, photosOnly ? 'photo' : 'document')} shown` : 'photos'} one by one: pick, reject or rate`;
}

export function projectPhotoRemoveRejectsBody(project: Pick<LibraryProject, 'name' | 'sync'>, count: number): string {
  return `Remove all ${countNoun(count, 'rejected photo')} from “${project.name}”, including those hidden by filters? ${photoRemovalConsequence(project)}`;
}
