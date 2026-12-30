import { countNoun, countText } from '@/lib/shell/copyFormat';

/** The request's label as the bar's title word: "warmer" reads "Warmer". */
function titleWord(label: string): string {
  const trimmed = label.trim();
  return trimmed ? trimmed.charAt(0).toLocaleUpperCase() + trimmed.slice(1) : trimmed;
}

/** A label that finishes "Made all 6 …" as a sentence: a comparative ("warmer", "more contrast", "less shine"). */
function readsAsChange(label: string): boolean {
  return /^(?:(?:a bit |slightly |much )?(?:more|less) \S|\S+er$)/iu.test(label.trim());
}

const NAMED_UNCHANGED = 2;
/** The photos a request left alone, by name while there are few. */
function unchangedLine(names: readonly string[], unmatched: boolean): string {
  if (names.length === 0) return '';
  const who = names.length <= NAMED_UNCHANGED ? names.join(' and ') : `The other ${names.length}`;
  if (unmatched) return `${who} ${names.length === 1 ? 'has' : 'have'} no similar photo to match.`;
  return `${who} stayed the same.`;
}

/** The panel's line for the drafts themselves. */
function draftedLine(drafts: number, total: number, label: string, rest: { readonly reference?: string | null; readonly unchanged?: readonly string[];
  /** The unchanged photos had no similar photo in the set to be matched to. */ readonly unmatched?: boolean } = {}): string {
  const change = label.trim().toLocaleLowerCase();
  const left = rest.unchanged ?? [];
  if (rest.reference) {
    if (drafts === 0) return `No drafts were made. ${left.length === 1 ? 'The other photo already looks' : 'The other photos already look'} like ${rest.reference}.`;
    return [`Matched ${countNoun(drafts, 'photo')} to ${rest.reference}. Check ${drafts === 1 ? 'it' : 'them'} on the grid.`, unchangedLine(left, false)].filter(Boolean).join(' ');
  }
  if (drafts === 0) return 'No drafts were made. The photos are unchanged.';
  if (left.length > 0 && drafts < total) return `${readsAsChange(change) ? `Made ${drafts} of ${total} ${change}` : `Made ${drafts} of ${total} drafts on the grid`}. ${unchangedLine(left, rest.unmatched === true)}`;
  if (readsAsChange(change)) {
    if (total === 1) return `Made it ${change}. Check it on the grid.`;
    return drafts === total ? `Made all ${drafts} ${change}. Check them on the grid.` : `Made ${drafts} of ${total} ${change}. Check them on the grid.`;
  }
  // Never the person's own words back at them ("Made 6 drafts: light grey background"): the bar on the grid names the change.
  return drafts === total ? `Made ${countNoun(drafts, 'draft')} on the grid.` : `Made ${countText(drafts)} of ${countText(total)} drafts on the grid.`;
}

/** A project Ask result painted on the grid: the bar across the top of the grid and the panel's one line. */
export const ASK_SET_GRID_COPY = {
  /** A new wish in one project while Ask's drafts wait in another. */
  waitsIn: (project: string, making: { readonly done: number; readonly total: number } | null, drafts: number) =>
    `Ask ${making ? `is still working in ${project}: ${countText(making.done)} of ${countText(making.total)}` : `still has ${countNoun(drafts, 'draft')} in ${project}`}. Keep or discard them there first.`,
  region: 'Ask drafts',
  /** The bar's line: count first, then what was asked. */
  barLine: (drafts: number, label: string) => {
    const word = titleWord(label);
    return word ? `${countNoun(drafts, 'draft')} · ${word}` : countNoun(drafts, 'draft');
  },
  /** With photos in doubt: what is good and what is not. What was asked stands in Ask beside it. */
  checkLine: (good: number, toCheck: number, kept: number) => [kept > 0 ? `${countText(kept)} kept` : null, good > 0 || kept === 0 ? `${countText(good)} ready` : null,
    `${countText(toCheck)} to check`].filter(Boolean).join(' · '),
  /** Drafts on photos a filter hides. */
  hiddenDrafts: (count: number) => `${count} not shown`,
  keptLine: (kept: number, label: string) => {
    const word = titleWord(label);
    return word ? `${kept} kept · ${word}` : `${kept} kept`;
  },
  /** Said by the grid's bar, the set review and Ask's thread alike, over one count (`askSetPreparedCount`). */
  preparing: (done: number, total: number) => `Making drafts: ${done} of ${total}…`,
  preparingCheck: (line: string, toCheck: number) => toCheck > 0 ? `${line} · ${countText(toCheck)} to check` : line,
  /** The line a request is answered with as its set starts; the thread shows the live count in its place. */
  isPreparingStart: (line: string) => /^Making drafts: 0 of \d+…$/u.test(line),
  /** A set photo with no draft to show says why, so 5 drafts of 6 never leave one tile unexplained. */
  tileNote: { unchanged: 'No change', 'no-line': 'Not sure it is crooked', skipped: 'Skipped', reference: 'Reference', failed: 'Not drafted', making: 'Making draft' },
  /** Where a cropped draft sits, beside its state; a crop or turn that cuts the product says so first. */
  cropNote: { product: 'on product', 'product-cut': 'Cuts product', center: 'centered' },
  showProduct: 'Show the Product…',
  showProductOn: (name: string) => `Show the product in ${name}`,
  tryAgain: 'Try Again',
  tryAgainOn: (name: string) => `Try Again on ${name}`,
  /** Said in Ask when Stop leaves some of a set undrafted. */
  stoppedLine: (drafts: number, left: number) =>
    `${drafts === 0 ? 'Stopped before any draft was made.' : `Stopped after ${countNoun(drafts, 'draft')}.`} ${countNoun(left, 'photo')} ${left === 1 ? 'has' : 'have'} Try Again on the grid.`,
  keepAll: 'Keep All',
  /** The filled button once some drafts are ticked: it keeps those, and says how many. */
  keepCount: (count: number) => `Keep ${count} Selected`,
  keepAllMeaning: (count: number) => count > 0 ? `Keeps the ${countNoun(count, 'selected photo')}, with one Undo each.` : 'Select a photo to keep it.',
  /** Nothing ticked: Keep All means all of them. */
  keepEveryMeaning: (count: number) => count > 0 ? `Keeps all ${countNoun(count, 'draft')}, with one Undo each.` : 'No draft can be kept yet.',
  keeping: (done: number, total: number) => `Keeping ${done} of ${total}…`,
  undoAll: 'Undo All',
  undoAllMeaning: (count: number) => `Undoes ${count === 1 ? 'the kept photo' : `all ${countNoun(count, 'kept photo')}`} from this Keep All. Photos edited since stay as they are.`,
  undoing: (done: number, total: number) => `Undoing ${done} of ${total}…`,
  /** Ask's answer to an undo that names no photo; the page says it too when Cmd+Z follows a Keep. */
  undoByNumber: (total: number, undoAllCount = 0) => undoAllCount > 0
    ? `Use Undo All, or type “undo #1” for one photo.`
    : `Name which photo number to undo (#1–#${total}), for example “undo #3”.`,
  discard: 'Discard',
  discardMeaning: 'Drops the drafts. No photo changes.',
  done: 'Done',
  stop: 'Stop',
  /** The panel's one line once the drafts are on the grid. */
  panelLine: (drafts: number, total: number, label: string, rest: Parameters<typeof draftedLine>[3] & { /** Photos this device could not draft; each has Try Again on its tile. */ readonly failed?: number } = {}): string => {
    const failed = rest.failed ?? 0;
    if (failed === 0) return draftedLine(drafts, total, label, rest);
    const trouble = `${countNoun(failed, 'photo')} couldn’t be drafted. Try Again is on ${failed === 1 ? 'its tile' : 'their tiles'}.`;
    return drafts === 0 && !rest.unchanged?.length ? `No drafts were made. ${trouble}` : `${draftedLine(drafts, total, label, rest)} ${trouble}`;
  },
  /** The panel's answer where some photos are in doubt; the grid shows them first. */
  panelCheckLine: (good: number, toCheck: number) => `${good === 0 ? 'None is' : `${countText(good)} ${good === 1 ? 'is' : 'are'}`} ready to keep. ${countText(toCheck)} ${toCheck === 1 ? 'needs' : 'need'} a look and ${toCheck === 1 ? 'stands' : 'stand'} first on the grid, with the reason under ${toCheck === 1 ? 'it' : 'each'}.`,
  /** Ends the panel's line when a part of the request was not drafted, so a set never reads as finished without it. */
  leftOut: (line: string, words: string | null) => words ? `${line} Not done: ${words}.` : line,
  /** The look proposal folded to its title row once a person asks for something. */
  showLook: 'Show',
};
