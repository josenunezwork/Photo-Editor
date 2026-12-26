export const LAYERS_LEFT_OUT_MESSAGE = 'Not all of its layers can be read, so it was left as it is. To edit it without them, open it in a tab.';

/** A photo's file holds layers that could not be read, so a copy saved in its place would lose them. */
export class LayersLeftOutError extends Error {
  override readonly name = 'LayersLeftOutError';

  constructor() {
    super(LAYERS_LEFT_OUT_MESSAGE);
  }
}

/** The photo last opened for a moment without all its layers. Only one is open like that at a time, and its id never comes back. */
let openedWithoutThem: string | null = null;

export function noteLayersLeftOut(documentId: string): void {
  openedWithoutThem = documentId;
}

/** In a tab the person sees what a file came without, and saving it is their choice. Work that opens a photo itself has to ask here. */
export function assertNoLayersLeftOut(documentId: string): void {
  if (documentId === openedWithoutThem) throw new LayersLeftOutError();
}
