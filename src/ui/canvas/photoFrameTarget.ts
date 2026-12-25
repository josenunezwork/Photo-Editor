let target: string | null = null;

/** The frame a dragged photo or file would land in. The overlay reads it on each paint, so a drag re-renders nothing. */
export const photoFrameTarget = (): string | null => target;
export function pointAtPhotoFrame(frameId: string | null): void { target = frameId; }
