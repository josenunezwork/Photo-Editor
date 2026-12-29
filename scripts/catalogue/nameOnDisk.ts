/**
 * One spelling for all names that a Mac's disk takes for the same file: "Mug.png" and "mug.png", "Straße" and "STRASSE",
 * an é in one sign or in two. Only upper case spells ß out, and lower case alone leaves it, so both are needed.
 * For comparing only: a file keeps the name it has.
 */
export const nameOnDisk = (path: string): string => path.normalize('NFC').toLowerCase().toUpperCase().toLowerCase().normalize('NFC');
