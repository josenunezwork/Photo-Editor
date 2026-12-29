/**
 * The one rule for names of files: what a result may be called, and when two names are one file. The kit in the box, the app
 * that checks what leaves the box, and the command that writes a folder all ask here. When two of them had a rule of their own,
 * the box took a name, the app refused it, and every result of the run was gone.
 */

/** A Mac takes no more letters for one name; one sign can count twice. A folder that is put in front of a name in Downloads needs room, too. */
const MOST_LETTERS = 240;
/** Control and direction signs, ends of lines, and halves of a sign. */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]+/gu;

/** A name as it stands in a sentence or in what a model reads: in one line, whatever is in it. */
export const oneLine = (name: string): string => name.replace(UNSEEN, ' ');

/**
 * The name a result gets, `name` or `folder/name`, at most two folders deep and always inside its own folder; null when no file
 * can have it. A Mac takes quotes, question marks and two spaces, so a copy may keep the name of a given file, whatever it is.
 */
export function resultName(path: unknown): string | null {
  if (typeof path !== 'string') return null;
  const parts = path.split('/').map(part => oneLine(part).trim());
  return parts.length <= 3 && parts.every(part => part !== '' && !part.startsWith('.') && part.length <= MOST_LETTERS) ? parts.join('/') : null;
}

/**
 * Two names with the same key are one file on a Mac: capitals do not count there, and neither does how a letter is written
 * (ß is ss, ﬁ is fi). Sign by sign, because small letters depend on what stands beside them.
 */
export const nameKey = (name: string): string => [...name.normalize('NFD')].map(sign => sign.toLowerCase().toUpperCase().toLowerCase()).join('').replace(/\p{Default_Ignorable_Code_Point}/gu, '').normalize('NFC');

/** `name.ending`, or `name (2).ending` and so on when `isTaken` says so. */
export function freeName(name: string, isTaken: (name: string) => boolean): string {
  const dot = name.lastIndexOf('.'), stem = dot > name.lastIndexOf('/') + 1 ? name.slice(0, dot) : name, ending = name.slice(stem.length);
  let free = name;
  for (let count = 2; isTaken(free); count += 1) free = `${stem} (${count.toString()})${ending}`;
  return free;
}
