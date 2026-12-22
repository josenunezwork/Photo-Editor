import type { LookVersionUse } from './lookVersionUse';

export interface LookVersionFacts {
  /** Undo restores a photo kept with a version after that version was deleted by hand. */
  readonly undoStillWorks: boolean;
  /**
   * A draft made with a deleted version can still be kept, when no newer saved version of other content exists (one
   * that does makes Keep refuse it, delete or not).
   */
  readonly draftsStillKeepable: boolean;
}

/**
 * What `projectMethodKeep.deletedVersion.test.ts` shows: Undo and Keep read the look from the run's own stored plan,
 * not from the saved version, so deleting the version by hand takes neither away. If that test ever shows otherwise,
 * change these and the sentences follow.
 */
export const LOOK_VERSION_FACTS: LookVersionFacts = Object.freeze({ undoStillWorks: true, draftsStillKeepable: true });

const count = (n: number) => n.toLocaleString('en-US');
const keptPhotos = (n: number) => `${count(n)} kept ${n === 1 ? 'photo' : 'photos'}`;
const drafts = (n: number) => `${count(n)} ${n === 1 ? 'draft' : 'drafts'}`;
const END = 'This cannot be undone.';
const NO_MORE_USE = 'You won’t be able to use this version again.';

/** The kept photos' sentence; `subject` is how the sentence names them. */
function keptSentence(subject: 'they' | 'it' | 'the-kept', one: boolean, undo: boolean): string {
  const head = subject === 'the-kept' ? (one ? 'The kept photo stays as it is' : 'The kept photos stay as they are')
    : one ? 'It stays as it is' : 'They stay as they are';
  const pronoun = one ? 'it' : 'them';
  return undo ? `${head}, and Undo still works on ${pronoun}.` : `${head}. Undo will no longer work on ${pronoun}.`;
}

/** Null when nothing true can be said: see `newestContent` on `lookVersionDeleteText`. */
function draftSentence(subject: 'they' | 'the-drafts', one: boolean, keepable: boolean, newestContent: boolean): string | null {
  if (keepable && !newestContent) return null;
  const head = subject === 'the-drafts' ? (one ? 'The draft' : 'The drafts') : one ? 'It' : 'They';
  return `${head} can ${keepable ? 'still' : 'no longer'} be kept.`;
}

/**
 * The Looks dialog's confirmation before a version is deleted by hand: what was made with it, and what deleting it
 * costs. `use` is null when this device could not read which photos were made with it. Blocked only while an
 * unfinished run uses the version.
 *
 * `newestContent` is true only when no newer saved version of the look has other content. Otherwise Keep already
 * refuses this version's drafts, whatever the delete does, so the confirmation says nothing about keeping them.
 */
export function lookVersionDeleteText(name: string, version: number, use: LookVersionUse | null,
  facts: LookVersionFacts, newestContent: boolean): { readonly text: string; readonly blocked: boolean } {
  const what = `${name}, version ${version}`;
  const ask = `Delete ${what}?`;
  if (use === null) return { text: `${ask} This device could not read which photos were made with it. ${END}`, blocked: false };
  if (use.running) return { text: `A run is using ${what} now. Delete it after the run finishes.`, blocked: true };
  const { kept, drafts: draftCount } = use;
  if (kept <= 0 && draftCount <= 0) return { text: `${ask} No photo in this project was made with it. ${END}`, blocked: false };
  const parts: (string | null)[] = [ask];
  if (kept > 0 && draftCount > 0) {
    parts.push(`${keptPhotos(kept)} and ${drafts(draftCount)} were made with it.`,
      keptSentence('the-kept', kept === 1, facts.undoStillWorks), draftSentence('the-drafts', draftCount === 1, facts.draftsStillKeepable, newestContent));
  } else if (kept > 0) {
    parts.push(`${keptPhotos(kept)} ${kept === 1 ? 'was' : 'were'} made with it.`, keptSentence(kept === 1 ? 'it' : 'they', kept === 1, facts.undoStillWorks));
  } else {
    parts.push(`${drafts(draftCount)} ${draftCount === 1 ? 'was' : 'were'} made with it.`,
      draftSentence('they', draftCount === 1, facts.draftsStillKeepable, newestContent));
  }
  parts.push(NO_MORE_USE, END);
  return { text: parts.filter((part): part is string => part !== null).join(' '), blocked: false };
}

export const DELETE_LOOK_COPY = Object.freeze({
  launch: 'Delete…', title: 'Delete Look', action: 'Delete Look', cancel: 'Cancel',
  /** While Delete is held: the runs are being read. */
  checking: 'Checking which photos were made with this look…',
  failed: 'The look could not be deleted. It is still in the list; try again.',
});

/** What was made with every version of a look together; null when the runs could not be read. */
export function wholeLookUse(use: ReadonlyMap<string, LookVersionUse> | null, digests: readonly string[]): LookVersionUse | null {
  if (!use) return null;
  const total = { kept: 0, drafts: 0, running: false };
  for (const digest of digests) {
    const entry = use.get(digest);
    if (!entry) continue;
    total.kept += entry.kept;
    total.drafts += entry.drafts;
    total.running ||= entry.running;
  }
  return total;
}

/**
 * The Looks dialog's confirmation before a whole look is deleted. The kept photos and the drafts read as they do for
 * one version: once every version is gone no newer one is left to refuse a draft. `draftsKeepable` is false when an
 * editor update already refuses the look's drafts, and the sentence then leaves keeping them out. `unattended` adds
 * what a watched folder or a scheduled run does without the look, for the builds that have them.
 */
export function lookDeleteText(name: string, versions: number, use: LookVersionUse | null,
  options: { readonly draftsKeepable: boolean; readonly unattended: boolean }): { readonly text: string; readonly blocked: boolean } {
  if (use?.running) return { text: `A run is using “${name}” now. Delete it after the run finishes.`, blocked: true };
  const parts: (string | null)[] = [versions > 1 ? `Delete “${name}” and all ${count(versions)} of its versions?` : `Delete “${name}”?`];
  if (use === null) parts.push('This device could not read which photos were made with it.');
  else if (use.kept <= 0 && use.drafts <= 0) parts.push('No photo in this project was made with it.');
  else {
    const made = [use.kept > 0 ? keptPhotos(use.kept) : '', use.drafts > 0 ? drafts(use.drafts) : ''].filter(Boolean).join(' and ');
    parts.push(`${made} ${use.kept + use.drafts === 1 ? 'was' : 'were'} made with it.`);
    if (use.kept > 0) parts.push(keptSentence('the-kept', use.kept === 1, LOOK_VERSION_FACTS.undoStillWorks));
    if (use.drafts > 0) parts.push(draftSentence('the-drafts', use.drafts === 1, LOOK_VERSION_FACTS.draftsStillKeepable, options.draftsKeepable));
  }
  if (options.unattended) parts.push('A watched folder or scheduled run set to use it will not run.');
  parts.push(END);
  return { text: parts.filter((part): part is string => part !== null).join(' '), blocked: false };
}

/** The line shown after a look changes: how many kept photos would be run again with the newest version. */
export const LOOK_CHANGE_COPY = Object.freeze({
  /** Empty at 0: the page shows no line. */
  line: (kept: number): string => kept <= 0 ? ''
    : kept === 1 ? '1 kept photo would be redone. It stays as it is until you keep the new result.'
      : `${count(kept)} kept photos would be redone. They stay as they are until you keep the new results.`,
  goBack: 'Go Back to the Previous Version' as const,
});
