/** What a road says to reassure. It stands behind Details; the result's line holds all the other lines. */
export const QUIET = { originals: 'Your originals have not changed.', anew: 'All of it was made once more in one go. What you kept before is still where it was.' } as const;
export const isQuietLine = (line: string): boolean => line === QUIET.originals || line === QUIET.anew || line.endsWith('The files you chose are as they were.');
