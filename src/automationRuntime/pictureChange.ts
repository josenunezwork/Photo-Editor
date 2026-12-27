/** How much a finished command changed the picture, for a program that cannot tell a weak change from none by looking. */
import type { PixelBuffer } from '@/tools/select/fuzzy';
import { useEditorStore } from '@/state/editorStore';

/** The long side the photo is read at, before and after: small enough to cost a command nothing a person would notice. */
const EDGE = 256;
/** A step of a point's value from 0 to 255 that counts as changed: one step alone is rounding. */
const ONE_STEP = 1;
/** Light that moved less than this, on points of which none moved far, is a change people do not see. Color as a share says
 * little here: a twentieth of the color of a pale wall is nothing. */
const HARDLY = 0.015;
const HARDLY_ANYWHERE = 0.03;

export interface PictureChange {
  /** Light of the changed part, compared with before: 1.1 is a tenth lighter. */
  readonly lightTimes: number;
  /** Color of the changed part, compared with before: 0 is gray. */
  readonly colorTimes: number;
  /** The share of the picture that changed, from 0 to 1. */
  readonly changedShare: number;
  /** The largest change of one point, from 0 to 1. */
  readonly mostChanged: number;
  readonly note?: string;
}

/** The open photo as it looks now, or null when it cannot be read. */
export async function readPictureSmall(): Promise<PixelBuffer | null> {
  const { document, resourceBridge } = useEditorStore.getState();
  if (!document || !resourceBridge?.captureCompositeSampleAsync) return null;
  await resourceBridge.whenPhotoDrawn?.();
  if (useEditorStore.getState().document !== document) return null;
  return resourceBridge.captureCompositeSampleAsync(EDGE);
}

const rounded = (value: number): number => Math.round(value * 1000) / 1000;
const times = (after: number, before: number): number => rounded(before > 0 ? after / before : after > 0 ? 100 : 1);

/** Null for pictures of two shapes: there no point has a partner. */
export function pictureChange(before: PixelBuffer, after: PixelBuffer): PictureChange | null {
  if (before.width !== after.width || before.height !== after.height) return null;
  let changed = 0, most = 0, lightBefore = 0, lightAfter = 0, colorBefore = 0, colorAfter = 0;
  const read = ({ data }: PixelBuffer, at: number) => {
    const opaque = data[at + 3]! / 255, r = data[at]! * opaque, g = data[at + 1]! * opaque, b = data[at + 2]! * opaque;
    return { b, color: Math.max(r, g, b) - Math.min(r, g, b), g, light: 0.2126 * r + 0.7152 * g + 0.0722 * b, r };
  };
  for (let at = 0; at < before.data.length; at += 4) {
    const old = read(before, at), now = read(after, at);
    const far = Math.max(Math.abs(old.r - now.r), Math.abs(old.g - now.g), Math.abs(old.b - now.b), Math.abs(before.data[at + 3]! - after.data[at + 3]!));
    if (far === 0) continue;
    most = Math.max(most, far);
    // Every point that moved at all counts for light and color, or a change of one step everywhere would look like none.
    if (far > ONE_STEP) changed += 1;
    lightBefore += old.light; lightAfter += now.light; colorBefore += old.color; colorAfter += now.color;
  }
  const change = {
    changedShare: rounded(changed / (before.data.length / 4)), colorTimes: times(colorAfter, colorBefore),
    lightTimes: times(lightAfter, lightBefore), mostChanged: rounded(most / 255),
  };
  if (most === 0) return { ...change, note: 'The picture looks the same as before.' };
  if (Math.abs(change.lightTimes - 1) >= HARDLY || change.mostChanged >= HARDLY_ANYWHERE) return change;
  return { ...change, note: 'The picture hardly changed; a person may not see it. If it should show, undo this and use a clearly larger value. Sharpness and grain do not show in these numbers.' };
}
