/** What a run of Save All did: photo titles, in the order they were tried. */
export interface SaveAllOutcome {
  readonly saved: readonly { readonly title: string }[];
  readonly left: readonly { readonly tabId: string; readonly title: string; readonly reason: string }[];
}

/** Close All, while it runs: how many photos have changes, and whether the answer to its question was to save them all. */
let closeAll: { unsaved: number; saveAll: boolean } | null = null;
export function beginCloseAll(unsaved: number): { readonly saveAll: boolean } { closeAll = { unsaved, saveAll: false }; return closeAll; }
export function endCloseAll(): void { closeAll = null; }
/** More than one photo left to ask about: the question then offers one answer for all of them. */
export const closeAllMaySaveAll = (): boolean => closeAll !== null && !closeAll.saveAll && closeAll.unsaved > 1;
export function answerCloseAllWithSaveAll(): void { if (closeAll) closeAll.saveAll = true; }
/** True while Close All is running, so Save All runs straight through without asking how to group new photos. */
export const isCloseAllRunning = (): boolean => closeAll !== null;

let runSaveAll: (() => Promise<SaveAllOutcome>) | null = null;

/** The project save hands its Save All over here, because the menus may not import from the project screens. */
export function provideSaveAll(run: () => Promise<SaveAllOutcome>): void { runSaveAll = run; }

/** Saves every open photo that has changes. Its own notice says what was saved and names what was not. */
export function saveAllOpenPhotos(): Promise<SaveAllOutcome> {
  return runSaveAll ? runSaveAll() : Promise.resolve({ saved: [], left: [] });
}
