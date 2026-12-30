// Whether the person has the new Ask on, and whether they have seen the card about it: one small JSON file in the app's data folder.

import { readFileSync, renameSync, writeFileSync } from 'node:fs';

/** For people who never touched the setting. */
export const NEW_ASK_BY_DEFAULT = false;

export interface NewAskChoice {
  /** Null while the person has not chosen. */
  readonly on: boolean | null;
  readonly isKnown: boolean;
}

const UNTOUCHED: NewAskChoice = { on: null, isKnown: false };

/** No file: nobody has chosen. A file that cannot be read may have said no, so it counts as no. */
export function readNewAskChoice(path: string): NewAskChoice {
  try {
    const value = JSON.parse(readFileSync(path, 'utf8')) as Partial<NewAskChoice> | null;
    const on = value?.on;
    return { on: on === true || on === null ? on : false, isKnown: value?.isKnown === true };
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? UNTOUCHED : { on: false, isKnown: false };
  }
}

/** Throws when it cannot be written; the file from before is then still whole. */
export function writeNewAskChoice(path: string, choice: NewAskChoice): void {
  const next = `${path}.next`;
  writeFileSync(next, JSON.stringify(choice), { mode: 0o600 });
  renameSync(next, path);
}
