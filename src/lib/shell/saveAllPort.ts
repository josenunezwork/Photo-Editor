/** What a run of Save All did: photo titles, in the order they were tried. */
export interface SaveAllOutcome {
  readonly saved: readonly { readonly title: string }[];
  readonly left: readonly { readonly title: string; readonly reason: string }[];
}

let runSaveAll: (() => Promise<SaveAllOutcome>) | null = null;

/** The project save hands its Save All over here, because the menus may not import from the project screens. */
export function provideSaveAll(run: () => Promise<SaveAllOutcome>): void { runSaveAll = run; }

/** Saves every open photo that has changes. Its own notice says what was saved and names what was not. */
export function saveAllOpenPhotos(): Promise<SaveAllOutcome> {
  return runSaveAll ? runSaveAll() : Promise.resolve({ saved: [], left: [] });
}
