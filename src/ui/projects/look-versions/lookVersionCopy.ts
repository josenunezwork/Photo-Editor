import { APP_SHORT_NAME } from '@/lib/brand';
import { countNoun } from '@/lib/shell/copyFormat';
import { whenFragment } from '@/lib/shell/timeFormat';
import { PROJECT_LIFECYCLE_COPY } from '@/ui/projects/projectLifecycleCopy';
import type { DialogFact } from '@/ui/primitives/dialogParts';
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
  return undo ? `${head}, and Undo works on ${pronoun} as before.` : `${head}. Undo will no longer work on ${pronoun}.`;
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
  changed: 'This look has a version that was saved after you chose Delete, so nothing was deleted. Close this and choose Delete… again.',
  full: (limit: number) => `Recently deleted already holds ${count(limit)} looks from this project, so nothing was deleted. Restore one or delete one permanently first.`,
});

/** Saved looks this build cannot read. Removal is by hand only, and says first that an update might make the look readable. */
export const UNREADABLE_LOOKS_COPY = Object.freeze({
  listLabel: 'Looks this version can’t read', title: 'A look this version can’t read', remove: 'Remove…',
  meta: (name: string | null, versions: number, readable: number) => [name ? `“${name}”` : '', countNoun(versions, 'version'),
    readable > 0 ? `${count(readable)} more can be read` : ''].filter(Boolean).join(' · '),
  removeTitle: 'Remove Look', removeConfirm: 'Remove Look',
  removeBody: (name: string | null, readable: number) => [
    `Remove ${name ? `“${name}”` : 'this look'} from Saved Looks?`,
    `This version of ${APP_SHORT_NAME} can’t read it. Updating the app might make it readable, so reload the page first if you want to keep it.`,
    ...(readable > 0 ? [`Only the part that can’t be read is removed. The look goes back to the newest of the ${countNoun(readable, 'version')} that can be read.`] : []),
    'It moves to Recently deleted, unchanged. You can restore it until you delete it permanently, which deletes it for good.',
  ].join(' '),
  refused: {
    failed: 'The look could not be removed. Nothing was changed; try again.',
    changed: 'The saved looks changed while this was open, so nothing was removed. Close this and choose Remove… again.',
  },
});

/** Recently deleted in the Looks dialog. Its words are the deleted projects' own wherever both say the same thing. */
export const DELETED_LOOKS_COPY = Object.freeze({
  title: PROJECT_LIFECYCLE_COPY.deleted, toggle: (n: number) => `${PROJECT_LIFECYCLE_COPY.deleted} (${count(n)})`,
  retained: 'Deleted looks stay here until you delete them permanently. Restore brings back every version.',
  moved: PROJECT_LIFECYCLE_COPY.deletedNotice, undo: PROJECT_LIFECYCLE_COPY.undo, dismiss: PROJECT_LIFECYCLE_COPY.dismissUndo,
  restore: PROJECT_LIFECYCLE_COPY.restore, restored: (name: string) => `“${name}” is restored and back in Saved Looks.`,
  meta: (versions: number, when: string) => `${countNoun(versions, 'version')} · Deleted ${whenFragment(when)}`,
  permanent: PROJECT_LIFECYCLE_COPY.permanent, permanentTitle: 'Delete Look Permanently', permanentConfirm: PROJECT_LIFECYCLE_COPY.permanentConfirm,
  permanentBody: (name: string, versions: number) => `Permanently delete “${name}”${versions > 1 ? ` and all ${count(versions)} of its versions` : ''}? ${END} Photos kept with it stay as they are, and Undo works on them as before.`,
  permanentFacts: (versions: number): readonly DialogFact[] => [
    { label: versions > 1 ? `The look and all ${count(versions)} of its versions` : 'The look', value: 'Deleted', tone: 'danger' },
    { label: 'This cannot be undone', tone: 'warn' },
    { label: 'Photos kept with it, and Undo on them', value: 'Untouched', tone: 'success' },
  ],
  /** A deleted look no version of which names it. */
  unnamed: UNREADABLE_LOOKS_COPY.title,
  unreadablePermanentBody: (name: string) => `Permanently delete “${name}”? This version of ${APP_SHORT_NAME} can’t read it, and updating the app might make it readable. ${END} Photos kept with it stay as they are, and Undo works on them as before.`,
  unreadablePermanentFacts: [
    { label: 'The look', value: 'Deleted for good', tone: 'danger' },
    { label: `Updating ${APP_SHORT_NAME} might have made it readable`, tone: 'warn' },
    { label: 'This cannot be undone', tone: 'warn' },
    { label: 'Photos kept with it, and Undo on them', value: 'Untouched', tone: 'success' },
  ] as readonly DialogFact[],
  permanentFailed: 'The look could not be deleted. It is still in Recently deleted; try again.',
  refused: {
    missing: 'This look is no longer in Recently deleted.',
    conflict: (name: string) => `“${name}” was not restored, because this look was saved to the project again after you deleted it. Both are kept. To bring this one back, delete the one in Saved Looks first.`,
    unreadableConflict: 'This look was not restored, because its other versions changed after you removed it. It is still in Recently deleted, unchanged.',
    full: (limit: number) => `This project already has ${count(limit)} saved looks, so this one was not restored. It is still in Recently deleted. Delete a saved look first.`,
    unreadable: 'This version of the editor can’t read this look, so it was not restored. It is still in Recently deleted.',
    failed: 'The look could not be restored. It is still in Recently deleted; try again.',
  },
});

/**
 * The Looks dialog's confirmation before a whole look moves to Recently deleted. The kept photos and the drafts read as they do for
 * one version: once every version is gone no newer one is left to refuse a draft, and `readWholeLookUse` counts only
 * drafts Keep accepts. `unattended` adds what a watched folder or a scheduled run does without the look, for the
 * builds that have them.
 */
export function lookDeleteText(name: string, versions: number, use: LookVersionUse | null,
  options: { readonly unattended: boolean }): { readonly text: string; readonly blocked: boolean } {
  if (use?.running) return { text: `A run is using “${name}” now. Delete it after the run finishes.`, blocked: true };
  const parts: (string | null)[] = [`Move “${name}”${versions > 1 ? ` and all ${count(versions)} of its versions` : ''} to Recently deleted?`];
  if (use === null) parts.push('This device could not read which photos were made with it.');
  else if (use.kept <= 0 && use.drafts <= 0) parts.push('No photo in this project was made with it.');
  else {
    const made = [use.kept > 0 ? keptPhotos(use.kept) : '', use.drafts > 0 ? drafts(use.drafts) : ''].filter(Boolean).join(' and ');
    parts.push(`${made} ${use.kept + use.drafts === 1 ? 'was' : 'were'} made with it.`);
    if (use.kept > 0) parts.push(keptSentence('the-kept', use.kept === 1, LOOK_VERSION_FACTS.undoStillWorks));
    if (use.drafts > 0) parts.push(draftSentence('the-drafts', use.drafts === 1, LOOK_VERSION_FACTS.draftsStillKeepable, true));
  }
  if (options.unattended) parts.push('A watched folder or scheduled run set to use it will not run while it is there.');
  parts.push('You can restore it until you delete it permanently.');
  return { text: parts.filter((part): part is string => part !== null).join(' '), blocked: false };
}

/** The line shown after a look changes: how many kept photos would be run again with the newest version. */
export const LOOK_CHANGE_COPY = Object.freeze({
  /** Empty at 0: the page shows no line. */
  line: (kept: number, handEdited = 0): string => kept <= 0 ? ''
    : kept === 1
      ? handEdited > 0
        ? '1 kept photo would be redone (changed by hand — your corrections stay). It stays as it is until you keep the new result.'
        : '1 kept photo would be redone. It stays as it is until you keep the new result.'
      : handEdited > 0
        ? `${count(kept)} kept photos would be redone, including ${count(handEdited)} changed by hand (your corrections stay). They stay as they are until you keep the new results.`
        : `${count(kept)} kept photos would be redone. They stay as they are until you keep the new results.`,
  goBack: 'Go Back to the Previous Version' as const,
});
