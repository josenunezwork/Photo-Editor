/** What the open photo offers a color picker. The canvas registers it, so UI primitives need neither the store nor the renderer. */
export interface PhotoColorSource {
  /** Colors used in the document, then the photo's own main colors. */
  readColors: () => Promise<readonly string[]>;
  /** False while there is no photo on screen to press, or a dialog covers it. */
  canPick: () => boolean;
  /** Lets the person press a point on the photo. Resolves to null when they back out. `before` is the color it replaces. */
  pick: (before: string, signal: AbortSignal) => Promise<string | null>;
}

/** On a control that starts or stops a pick: pressing it is not backing out of one. */
export const PHOTO_PICK_CONTROL = 'data-photo-pick';

let source: PhotoColorSource | null = null;

export function registerPhotoColorSource(next: PhotoColorSource): () => void {
  source = next;
  return () => { if (source === next) source = null; };
}

export function readPhotoColorSource(): PhotoColorSource | null {
  return source;
}
