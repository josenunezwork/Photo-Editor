import { countText } from '@/lib/shell/copyFormat';
import type { ProjectMethodFixKind, ProjectPhotoResolvedLookState } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { ProjectHoldGlyphFamily } from './projectHoldGlyphs';

export const PROJECT_GRID_COPY = {
  view: 'View', shortcuts: 'Shortcuts',
  size: 'Thumbnail size', sizes: ['S', 'M', 'L'], sizeNames: ['Small', 'Medium', 'Large'], square: 'Square crop',
  byProduct: 'By Product', products: 'Products', groupByProduct: 'Group by product',
  groupSimilarShots: 'Group similar shots', viewSimilarShots: 'View: Similar shots',
  /** The View popover's first row: how the photos are laid out. */
  arrange: 'Arrange', arrangeGrid: 'Grid', viewGrouped: 'View: By Product',
  lookStates: {
    'needs-check': 'Needs you',
    ready: 'Ready',
    kept: 'Kept',
    fixed: 'Fixed',
    held: 'Held',
  },
  /** A photo settled without a new picture says which way, not "Fixed": nothing about it was repaired. */
  settledStates: { original: 'Original', 'left-out': 'Left out' },
  runStates: { waiting: 'Waiting', working: 'Working', measuring: 'Checking' },
  /** After the state word on a result a remembered choice made (the same words as `USUAL_CHOICE_CAPTION`). */
  usualChoice: 'Your usual choice',
  /** The caption of a held photo whose reason the grid can't name in a few words. */
  openToCheck: 'Open to check',
  openToCheckTooltip: 'Open this photo to see why it needs you.',
  /** What a screen reader hears before a held photo's short reason. */
  heldPrefix: (state: string) => `${state}: `,
  details: (title: string) => `Photo details: ${title}`,
  photoIdentity: (title: string, productLabel: string) => `${productLabel} · ${title}`,
  /** Said after a photo's name when its tile takes focus; the other words are the caption's own. */
  spoken: { ready: 'ready, not kept', picked: 'picked', rejected: 'rejected', edited: 'edited' },
  /** The caption button's name: the tile above it already carries the photo's own. */
  renameNamed: (identity: string) => `Rename ${identity}`,
  rename: 'Rename Photos', renameOne: 'Rename Photo', renameMenu: 'Rename Photos…', renameMenuOne: 'Rename Photo…', name: 'Display name', pattern: 'Name pattern',
  patternHelp: 'Use {n} for consecutive numbers. Only display names change; files on disk keep their names.',
  save: 'Rename', cancel: 'Cancel', undo: 'Undo Rename',
  renamed: (count: number) => `${count} photo${count === 1 ? '' : 's'} renamed.`,
  failed: 'Names could not be confirmed. Reopen Rename to check the saved names before trying again.',
  refresh: 'Names saved. Reopen the project to refresh the grid.',
  conflict: 'These photos changed. Reopen Rename to review the current names.',
  quickLook: 'Quick Look', previewUnavailable: 'A larger preview is unavailable. Open the saved source to grant file access.',
  quickLookPosition: (position: number, total: number) => `${countText(position)} of ${countText(total)}`,
  quickLookSelectedPosition: (position: number, total: number) => `${countText(position)} of ${countText(total)} selected`,
  quickLookClose: 'Close',
  quickLookPrevious: 'Previous photo',
  quickLookNext: 'Next photo',
  quickLookHint: 'Arrows browse photos · Esc closes',
  quickLookCompareHint: 'Arrows browse photos · B shows Before · Esc closes',
  quickLookActualSize: 'Actual size', quickLookFit: 'Fit',
  quickLookBefore: 'Before',
  quickLookAfter: 'After',
  quickLookNotKept: 'not kept yet',
  quickLookResultImage: (title: string) => `Result: ${title}`,
  quickLookBeforeImage: (title: string) => `Before: ${title}`,
  quickLookBeforeLoading: 'Reading Before…',
  quickLookBeforeNoAccess: 'Before needs access to the original file.',
  quickLookBeforeUnavailable: 'Before can’t be read on this device.',
  /** The photo right-click menu; Rename uses `renameMenu` / `renameMenuOne` above, as the selection toolbar does. */
  menu: {
    open: 'Open', pick: 'Pick', reject: 'Reject', clearFlag: 'Clear Flag',
    rating: 'Rating', noRating: 'No Rating', stars: (count: number) => `${count.toString()} Star${count === 1 ? '' : 's'}`,
    current: 'Current', noFlag: 'No flag to clear',
    ratingNow: (count: number) => ` · ${count.toString()} Star${count === 1 ? '' : 's'}`,
    info: 'Photo Info…',
    /** The bar's More menu and this one share the words; both open the same confirmation. */
    remove: 'Remove from Project…',
  },
  metadataSaved: 'Photo review saved.', metadataFailed: 'The photo review could not be saved. Try again.',
  /** The Shortcuts hint's rows: the key, then what it does on the focused photo. */
  keyboard: [
    ['/', 'Find a photo'], ['Arrows', 'Move between photos'], ['Home, End', 'First or last photo'], ['⇧-click, ⇧-arrows', 'Select a range'], ['⌘-click', 'Add or remove one'],
    ['Drag', 'Select with a box, from empty space'], ['⌘A, Esc', 'Select all shown, clear'],
    ['Space', 'Quick Look; ticks while selecting'], ['Enter', 'Open'], ['F2', 'Rename'], ['I', 'Photo Info'],
    ['1–5, 0', 'Rate, clear rating'], ['P, X, U', 'Pick, reject, clear flag'], ['⌘Z', 'Undo'],
  ],
  /** Added to them in By Product. */
  keyboardByProduct: [['G', 'Make a product from the selection']],
};

/** The word for a photo's look state: the grid's caption and Photo Info say the same one. */
export function projectLookStateWord(state: Exclude<ProjectPhotoResolvedLookState, 'none'>, fixKind?: ProjectMethodFixKind): string {
  return state === 'fixed' && (fixKind === 'original' || fixKind === 'left-out')
    ? PROJECT_GRID_COPY.settledStates[fixKind] : PROJECT_GRID_COPY.lookStates[state];
}

/**
 * A held photo's reason: a few words for the card's caption line, the full sentence for its tooltip, and the drawing
 * it shares with the reasons that look alike on the photo.
 */
export interface ProjectGridHoldReason { readonly short: string; readonly full: string; readonly family: ProjectHoldGlyphFamily }

const HOLD = (short: string, full: string, family: ProjectHoldGlyphFamily): ProjectGridHoldReason => ({ short, full, family });
const HOLD_REASONS = {
  enlarge: HOLD('Too small', 'Too small for the result size; it would be stretched.', 'size'),
  edge: HOLD('Touches the edge', 'The product touches the edge of the photo.', 'edge'),
  several: HOLD('Several products', 'More than one product in the photo.', 'several'),
  person: HOLD('Person or animal', 'The photo may show a person or animal.', 'person'),
  textOver: HOLD('Text over product', 'Text over the product.', 'text'),
  words: HOLD('Words and pictures', 'Words and pictures, not a product photo.', 'text'),
  textBeside: HOLD('Text beside product', 'Text or marks beside the product.', 'text'),
  logo: HOLD('Logo', 'The logo needs you.', 'logo'),
  blends: HOLD('Blends in', 'The product blends into the background.', 'outline'),
  busy: HOLD('Busy background', 'The background is too busy to separate the product.', 'outline'),
  unclear: HOLD('Product unclear', 'The product’s outline wasn’t clear.', 'outline'),
  ragged: HOLD('Ragged edge', 'The cutout’s edge looks ragged or torn.', 'outline'),
  noProduct: HOLD('No product found', 'No single product was found.', 'outline'),
  shadow: HOLD('Hard shadow', 'The shadow doesn’t match the look’s shadow setting.', 'light'),
  background: HOLD('Old background shows', 'Some of the old background still shows.', 'light'),
  tone: HOLD('Detail could clip', 'Light or dark detail could be lost.', 'light'),
  framing: HOLD('Framing is off', 'The product’s framing needs you.', 'edge'),
  size: HOLD('Wrong size', 'The result came out at the wrong size.', 'size'),
  body: HOLD('Product changed', 'The result changed the product itself.', 'changed'),
  step: HOLD('Held by a step', 'A step of the look held this photo.', 'changed'),
  edited: HOLD('Edited since the run', 'The photo changed after the run.', 'changed'),
  unreadable: HOLD('Couldn’t prepare', 'A result couldn’t be prepared for this photo.', 'changed'),
  interrupted: HOLD('Interrupted', 'Interrupted while saving this result.', 'changed'),
  storageFull: HOLD('No room left', 'No storage space left on this device for prepared results.', 'changed'),
} as const;

/** Every reason a card can name, for surfaces and tests that list them. */
export const PROJECT_GRID_HOLD_REASONS: readonly ProjectGridHoldReason[] = Object.values(HOLD_REASONS);

const HOLD_TOKENS: ReadonlyMap<string, ProjectGridHoldReason> = new Map<string, ProjectGridHoldReason>([
  ['source-enlargement-required', HOLD_REASONS.enlarge],
  ['cropped-at-source-frame', HOLD_REASONS.edge],
  ['more-than-one-product', HOLD_REASONS.several], ['incomplete-pair', HOLD_REASONS.several],
  ['words-and-pictures', HOLD_REASONS.words],
  ['person-or-animal', HOLD_REASONS.person],
  ['overlay-text', HOLD_REASONS.textOver], ['possible-overlay-text', HOLD_REASONS.textOver],
  ['margin-text', HOLD_REASONS.textBeside], ['adjacent-text-or-marks', HOLD_REASONS.textBeside], ['edge-text-or-marks', HOLD_REASONS.textBeside],
  ...['mark-overlap', 'mark-not-found', 'logo-uncertain', 'logo-differs', 'logo-aspect-mismatch', 'logo-residual', 'mark-not-on-plain-background',
    'mark-not-visible', 'invalid-replacement-mark', 'mark-check-failed'].map(token => [token, HOLD_REASONS.logo] as const),
  ['detached-ink-islands', HOLD_REASONS.background],
  ['low-contrast', HOLD_REASONS.blends],
  ...['not-separated', 'matte-confidence-unavailable', 'matte-confidence-too-low', 'edge-disagreement', 'model-unsure', 'split-subject',
    'contradicts-classical-mask', 'implausible-subject-size', 'admitted-matte-required'].map(token => [token, HOLD_REASONS.unclear] as const),
  ['outline-ragged', HOLD_REASONS.ragged], ['part-torn', HOLD_REASONS.ragged],
  ...['no-subject', 'empty-subject', 'subject-prompt-not-found', 'subject-evidence-unavailable'].map(token => [token, HOLD_REASONS.noProduct] as const),
  ['shadow-policy-conflict', HOLD_REASONS.shadow],
  ...['comparable-tone-evidence-unavailable', 'reference-white-point-unavailable', 'reference-tone-cap-exceeded'].map(token => [token, HOLD_REASONS.tone] as const),
  ['product-body-altered', HOLD_REASONS.body],
  ...['stale-sample', 'stale-subject-evidence', 'stale-mark-evidence', 'invalid-mark-evidence', 'stale-source'].map(token => [token, HOLD_REASONS.edited] as const),
  ...['source-resource-limit', 'unsupported-source-intake', 'source-unavailable', 'execution-time-limit', 'internal-method-error']
    .map(token => [token, HOLD_REASONS.unreadable] as const),
]);

const HOLD_METRICS: ReadonlyMap<string, ProjectGridHoldReason> = new Map<string, ProjectGridHoldReason>([
  ['subject-position', HOLD_REASONS.framing], ['subject-fill', HOLD_REASONS.framing], ['source-preservation', HOLD_REASONS.framing],
  ['background-evenness', HOLD_REASONS.background], ['background-residual', HOLD_REASONS.background],
  ['tone-clipping', HOLD_REASONS.tone], ['output-size', HOLD_REASONS.size],
]);

/** Matches `STORAGE_LIMIT_LEAD` in `projectMethodCopy.ts` without importing lazy method copy into the eager grid bundle. */
const STORAGE_LIMIT_LEAD = 'Not enough room for prepared results on this device.';

export interface ProjectGridHoldReasonContext {
  readonly subjectRoute?: string;
  readonly itemStatus?: string;
}

/**
 * The run's recorded hold reasons (`failures`, newest structure first, or the item's skip reason) in a few words,
 * following Review's grouping. Only known tokens are named, so no internal word reaches the card; anything else reads
 * "Open to check".
 */
export function projectGridHoldReason(
  failures: readonly string[],
  skipReason: string | null,
  context?: ProjectGridHoldReasonContext,
): ProjectGridHoldReason {
  for (const failure of failures.length ? failures : skipReason ? [skipReason] : []) {
    if (failure.startsWith('capability-')) return HOLD_REASONS.step;
    // `<head>; <detail>` keeps its most specific part last.
    for (const token of failure.split('; ').reverse()) {
      if (token === 'not-separated' && context?.subjectRoute === 'busy-scene') return HOLD_REASONS.busy;
      const named = HOLD_TOKENS.get(token);
      if (named) return named;
    }
    const metric = HOLD_METRICS.get(failure.split(':')[0]!);
    if (metric) return metric;
    if (/^mask covers/u.test(failure)) return HOLD_REASONS.unclear;
    if (/^mask touches/u.test(failure)) return HOLD_REASONS.edge;
    if (/busy/u.test(failure)) return HOLD_REASONS.busy;
  }
  if (typeof skipReason === 'string' && skipReason.startsWith(STORAGE_LIMIT_LEAD)) return HOLD_REASONS.storageFull;
  if (context?.itemStatus === 'uncertain') return HOLD_REASONS.interrupted;
  return HOLD(PROJECT_GRID_COPY.openToCheck, PROJECT_GRID_COPY.openToCheckTooltip, 'changed');
}
