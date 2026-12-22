/** Opens the Guides dialog on one guide. False when it could not take the request. */
type GuideEditListener = (guideId: string) => boolean;

let listener: GuideEditListener | null = null;

/** The Guides… launcher is the one listener; the canvas double-click asks through here instead of holding its ref. */
export function onGuideEditRequest(next: GuideEditListener): () => void {
  listener = next;
  return () => { if (listener === next) listener = null; };
}

export function requestGuideEdit(guideId: string): boolean {
  return listener?.(guideId) ?? false;
}
