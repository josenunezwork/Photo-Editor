import { countNoun } from '@/lib/shell/copyFormat';

export const ASK_SET_COPY = {
  action: 'Apply to other photos…', title: 'Apply to Other Photos',
  description: 'Preview this edit on each photo. Keep changes only the selected photos, one Undo each. Everything stays on this device.',
  same: 'Same settings', sameMeaning: 'Every photo gets the same edits.',
  match: 'Match this photo', matchMeaning: 'Adjust each photo’s tone and color balance toward this one; creative effects stay.',
  add: 'Add photos…', stop: 'Stop', close: 'Done',
  empty: 'Open or add another photo to try this edit.', unavailable: 'Keep an on-device, whole-photo edit first.',
  unsupported: 'This edit uses a selected area. Keep a whole-photo edit to use it on a set.',
  changed: 'The photo changed after its preview. Open this sheet again to review it.',
  missing: 'This photo is no longer open.', locked: 'Unlock the photo and clear its selection first.',
  previewFailed: 'This device could not preview the photo. The original is unchanged. Try again.', loadFailed: 'This device could not load the photo.', publicationFailed: 'The photo could not be changed safely.',
  capacity: 'The photo could not be opened. The open-photo or device memory limit may have been reached.',
  stopped: 'Stopped before applying this photo.', noChange: 'Its tone already matches; there is no change to apply.',
  recipeMeaning: 'A recipe saves these settings so you can run them on other photos later.',
  recipeId: 'Recipe ID',
  recipe: 'Save as recipe', recipeName: 'Recipe name', recipeSaved: 'Recipe saved on this device.', recipeFailed: 'The recipe could not be saved on this device.',
  lookLabel: 'Edit',
  targets: 'Photos to preview', tabs: 'Open photos', project: 'This project', selection: 'Selected photos',
  projectMeaning: 'Keep saves each changed photo as a version of its project item. Original files and existing versions stay available.',
  fidelity: 'Save project results as', editable: 'With layers', rendered: 'One layer',
  renderedMeaning: 'One-layer versions bake layers, masks and effects into the pixels; they are no longer separately editable.',
  /** The set header's always-visible reminder while One layer is chosen; the full sentence stays under the select. */
  renderedHeaderNote: 'Keep flattens each photo to one layer.',
  saveFailed: 'The project version couldn’t be saved. Open this sheet again to retry.',
  savedSummary: (saved: number, changed: number, skipped: number) => `${countNoun(saved, 'version')} saved; ${countNoun(changed, 'photo')} kept in tabs; ${countNoun(skipped, 'photo')} skipped.`,
  preparing: 'Preparing previews…',
  reviewCount: (selected: number, total: number) => `${countNoun(selected, 'photo')} ready to keep · ${countNoun(total, 'photo')} in this group`,
  keepCount: (count: number) => `Keep ${count}`,
  progress: (done: number, total: number, name?: string) => `${done} of ${total}${name ? `: ${name}` : ''}`,
  summary: (applied: number, skipped: number) => `${countNoun(applied, 'photo')} changed; ${countNoun(skipped, 'photo')} skipped.`,
  stopping: 'Stopping…',
  stoppingAfter: (name?: string) => name ? `Finishing ${name}, then stopping…` : 'Stopping…',
  stoppedSummary: (changed: number, notStarted: number) => `Stopped. ${countNoun(changed, 'photo')} changed; ${notStarted} not started.`,
  stoppedSavedSummary: (saved: number, changed: number, notStarted: number) =>
    `Stopped. ${countNoun(saved, 'version')} saved; ${countNoun(changed, 'photo')} kept in tabs; ${notStarted} not started.`,
};

/** Count first, then the project name; a blank name drops the separator instead of leaving a dangling dot. */
function withProject(count: string, projectName: string): string {
  const name = projectName.trim();
  return name ? `${count} · ${name}` : count;
}

/**
 * The Ask header's scope line for a set: count first, then the project, so the part that matters survives the
 * truncation at 1280 px. `title` is the hover line, which names the whole set as "your photos".
 */
export const ASK_SET_HEADER_COPY = {
  project: (projectName: string, count: number) => withProject(countNoun(count, 'photo'), projectName),
  selection: (projectName: string, count: number) => withProject(countNoun(count, 'selected photo'), projectName),
  openTabs: (count: number) => countNoun(count, 'open photo'),
  /** Once every keepable photo is kept: "12 kept · Products". */
  kept: (projectName: string, count: number) => withProject(`${count} kept`, projectName),
  title: (scope: string) => `${scope.replace(/[.!?…]+$/u, '')}. Ask for an edit across your photos.`,
};

export { ASK_SET_GRID_COPY } from '@/ui/projects/askSetGridCopy';

/** The scope line above Ask's box: which photos the request covers, the picker behind it, and the one-photo sample. */
export const ASK_SET_SCOPE_COPY = {
  all: (count: number) => count === 1 ? 'The one photo in this project' : `All ${countNoun(count, 'photo')}`,
  these: (count: number) => count === 1 ? 'This photo' : `These ${countNoun(count, 'photo')}`,
  otherPhotos: (count: number) => count === 1 ? 'The other photo' : `The other ${countNoun(count, 'photo')}`,
  openTabs: (count: number) => count === 1 ? 'The open photo' : `The ${countNoun(count, 'open photo')}`,
  otherOpenTabs: (count: number) => count === 1 ? 'The other open photo' : `The other ${countNoun(count, 'open photo')}`,
  /** Words that name a subject leave out the photos without one; which those are is known only once each is read. */
  only: { product: 'products only', portrait: 'portraits only', dark: 'only the dark ones', bright: 'only the bright ones', blur: 'only the soft ones' },
  drafts: (count: number) => count === 1 ? 'This draft' : `These ${countNoun(count, 'draft')}`,
  /** Words the live drafts do not take start a new set in their place. */
  replaces: (count: number) => `replaces ${countNoun(count, 'draft')}`,
  title: 'Photos to Change',
  show: (label: string) => `${label}. Show or change these photos`,
  choices: 'Which photos',
  /** The number the set's drafts carry and words can use ("make #2 cooler"): the photo's place in the request. */
  photoNumber: (number: number) => `#${number}`,
  selected: (count: number) => count === 1 ? 'The selected photo' : `The ${countNoun(count, 'selected photo')}`,
  /** The photos a filter leaves on the grid. */
  shown: (count: number) => count === 1 ? 'The photo shown' : `The ${countNoun(count, 'photo')} shown`,
  shownNow: (count: number) => `${count} shown`,
  needYou: (count: number) => count === 1 ? 'The photo that needs you' : `The ${countNoun(count, 'photo')} that need you`,
  group: (label: string, count: number) => `${label} (${count})`,
  fromWords: 'Your words name these photos. Change the words to choose others.',
  tryOne: 'Try One First',
  tryOneHint: (name: string, total: number) => `Drafts ${name} only. Then you can do the other ${total - 1}.`,
  sampleDrafting: (total: number) => `Trying 1 of ${total}…`,
  sampleShown: (total: number, name: string) => `Tried on 1 of ${total}: ${name}`,
  sampleKeepFirst: 'Keep this photo first. Its hand-picked product is lost otherwise.',
  /** One photo is what is left when the others were removed from the project: there is no rest to do. */
  sampleReply: (total: number) => total === 1 ? 'Drafted the one photo left.' : `Drafted 1 of ${countNoun(total, 'photo')}. Look right? Do the rest below.`,
  rest: (total: number) => total === 2 ? 'Do the Other Photo' : `Do the Other ${total - 1}`,
};

/** The set words Ask's own thread and host say (scope hints, the saved-photos row); the review's words live in askSetReviewCopy. */
export const ASK_SET_REVIEW_THREAD_COPY = {
  matchLabel: 'Match the set',
  projectScopeHint: (projectName: string, count: number) => `Ready for “${projectName}” (${countNoun(count, 'photo')}). Ask for an edit across the set.`,
  selectionScopeHint: (projectName: string, count: number) => `Ready for ${countNoun(count, 'selected photo')} in “${projectName}”. Ask for an edit across the selection.`,
  openTabsScopeHint: (count: number) => `Ready for ${countNoun(count, 'open photo')}.`,
  legacyUndoHint: ' Undo is beside each kept photo.',
  savedPhotos: (count: number) => `Review ${countNoun(count, 'saved photo')}`,
  savedPhotoVersions: (name: string) => `View versions of ${name}`,
  savedPhotoUnavailable: 'Saved photo unavailable',
  savedPhotosMeaning: 'Open a saved photo to review its versions. Restore a version there to change it.',
  replyRepeatSet: 'The set already has its own drafts. Use the photo checkboxes to choose which edits to keep.',
  /** Words for the photos that look one way: they are measured first, on this device. */
  measuringLooks: 'Checking these photos on this device…',
  /** The check was replaced by another request or closed before it answered. */
  measuringEnded: 'The check ended before it finished.',
  /** Whether a reply is the review's `replyAdjustedTiles`: the turn changed drafts another request made. */
  isAdjustedTiles: (line: string) => /^Updated #\d/u.test(line),
  nothingToRepeat: 'No earlier change to a set of photos here to repeat. Say what to change.',
  replySetNotUnderstood: 'Not sure what to change on this set. Try “skip #2”, “make #3 warmer”, or “keep all”.',
};


const percent = (share: number) => `${Math.round(share * 100)}%`;

export const ASK_SET_COMPARE_COPY = {
  modeLabel: 'Review layout',
  results: 'Results',
  compare: 'Compare',
  loading: 'Measuring the set…',
  loadFailed: 'This device could not open the comparison. Results still shows every draft.',
  measuring: (done: number, total: number) => `Measuring ${done} of ${countNoun(total, 'draft')}…`,
  consistent: (count: number) => `Product size and brightness look consistent across ${countNoun(count, 'draft')}.`,
  differs: (count: number, compared: number) => `${countNoun(count, 'draft')} of ${compared} differ${count === 1 ? 's' : ''} from the rest of the set. Select a badge to inspect it at 100%.`,
  tooFew: 'Compare needs at least three drafts with a result.',
  sizeSkipped: (count: number) => ` Product size is compared on plain backdrops only; ${countNoun(count, 'draft')} left out.`,
  noneReadable: 'None of these drafts could be read for comparison.',
  unreadable: (count: number) => ` ${countNoun(count, 'draft')} couldn't be read.`,
  informationOnly: 'Badges are information only; nothing changes until you Keep.',
  badge: {
    smaller: 'Smaller product',
    larger: 'Larger product',
    darker: 'Darker',
    brighter: 'Brighter',
  },
  badgeDetail: {
    smaller: (value: number, set: number) => `Product fills ${percent(value)} of the frame; the set's middle is ${percent(set)}.`,
    larger: (value: number, set: number) => `Product fills ${percent(value)} of the frame; the set's middle is ${percent(set)}.`,
    darker: (value: number, set: number) => `Lightness ${Math.round(value)}; the set's middle is ${Math.round(set)} (of 100).`,
    brighter: (value: number, set: number) => `Lightness ${Math.round(value)}; the set's middle is ${Math.round(set)} (of 100).`,
  },
  badgeLabel: (badge: string, ordinal: number, name: string, detail: string) => `${badge}: inspect #${ordinal} ${name} at 100%. ${detail}`,
  notCompared: 'Not compared',
  couldntRead: "Couldn't be read",
} as const;

/** Project Ask rest state: one status sentence and at most three next steps from the band's stage. */
export const ASK_PROJECT_REST_COPY = {
  empty: 'No photos in this project yet.',
  selectionScope: (count: number) => countNoun(count, 'selected photo'),
  /**
   * Scope line in Ask when "Fix with Ask" opened the first photo of a multi-photo need-you group. The reason is the
   * group row's own label ("Too small", "Text over product"), so a colon introduces it: "held for" read as broken
   * English for the adjective labels.
   */
  heldGroupScope: (count: number, reason: string) =>
    `1 of ${count} need you: ${reason.trim().toLowerCase()}. Fix this one, then Ask offers the rest.`,
  noLookStatus: (count: number) => `${countNoun(count, 'photo')} · no look yet`,
  noLookSuggested: (count: number) => `Suggested look for ${countNoun(count, 'photo')}. Nothing changes until you Keep.`,
  running: (done: number, total: number, held: number) => held > 0
    ? `${done} of ${total} done, ${held} ${held === 1 ? 'needs' : 'need'} you so far`
    : `${done} of ${total} done`,
  resultsWaiting: (ready: number, held: number) => {
    if (ready > 0 && held > 0) return `${ready} ready · ${held} ${held === 1 ? 'needs' : 'need'} you`;
    if (ready > 0) return `${ready} ready`;
    return `${held} ${held === 1 ? 'needs' : 'need'} you`;
  },
  /** The band's word: a photo finished by hand or with Ask is kept too, and may not have the look. */
  kept: (count: number) => `${countNoun(count, 'photo')} kept`,
  keepReady: (count: number) => `Keep ${count}`,
  showHeld: (count: number) => count === 1 ? 'Show the photo' : `Show the ${count}`,
  exportCount: (count: number) => `Export ${count}`,
  /** Beside the kept line when Export also sends photos without the look: `split` is the band's own words for it. */
  exportSplit: (count: number, split: string) => `Export ${count.toString()} is ${split}.`,
  exportChanged: (count: number) => `Export ${count} changed`,
  applyLookToNew: (count: number) => `Use the look on ${count} new`,
  changeLook: 'Looks…',
  lookRowLabel: 'Suggested look',
  lookChangesLabel: 'Changes to this look',
  /** Before the change chips, in their wrapping row: the primary above uses the look as it is. */
  lookChangesCaption: 'Change it first:',
  nextStepsLabel: 'Next steps',
  lookChangeLightGrey: 'Light gray instead',
  lookChangeWhite: 'White instead',
  lookChangeMoreRoom: 'More room',
  lookChangeLessRoom: 'Less room',
  lookChangeSoftShadow: 'Add a soft shadow',
  lookChangeNoShadow: 'No soft shadow',
  lookChangeSquare2000: 'Square 2000',
  /**
   * What the chips show: the project page's own chip words. The lookChange* sentences above stay what a chip sends,
   * because the look-request route reads those words.
   */
  lookChangeChip: {
    lightGrey: 'Light Gray', white: 'White', moreRoom: 'More Room', lessRoom: 'Less Room',
    softShadow: 'Soft Shadow', noShadow: 'No Shadow', square2000: 'Square 2000',
  },
} as const;
