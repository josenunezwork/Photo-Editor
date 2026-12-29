import type { dateInFolder as dateFromShell } from './linkedFolderDates';

/**
 * What `linkedFolderDates` comes to inside a worker: the desktop shell answers the window alone, so a folder file has no
 * known date there. Worker builds take this file for it (`sharedCodecWorkersInWorkerPass`).
 */
export const dateInFolder: typeof dateFromShell = () => Promise.resolve(undefined);
