/** One of the two pictures of a replacement, in its own pixels. */
export interface ContentsSize {
  readonly w: number;
  readonly h: number;
  readonly mask: boolean;
}

/** On the graphics card a layer's picture is held in half floats and its mask in bytes. */
const layerBytes = ({ h, mask, w }: ContentsSize) => w * h * (mask ? 12 : 8);
/** The small targets a checked copy is compared through. */
const CHECKS = 1024 * 1024;

/**
 * What Replace Contents holds beside the photo, counted at its highest moment.
 *
 * `retained`: History holds one picture, the one that does not show: the old one, and after Undo the new one. Undo and
 * Redo exchange the two, so the step is billed for the larger.
 * `initial`: the rest of the way there. First the file is read: its decoded pixels, their copy on the graphics card and
 * the new layer. Then the new layer waits beside the copy that Undo keeps of the old one. Cutting the new picture out
 * draws it twice at its own size, and holds what was drawn and the outline found.
 * `replay`: an exchange copies the picture that shows before the other one goes in, so for a moment both are held.
 */
export function replacementMemoryReservation(
  before: ContentsSize, after: ContentsSize, read: { readonly width: number; readonly height: number }, cutsOut = false,
): { retained: number; initial: number; replay: number } {
  const old = layerBytes(before), next = layerBytes(after), area = after.w * after.h;
  // A file larger than the graphics card takes is decoded whole, then made smaller.
  const whole = read.width * read.height > area ? 4 * read.width * read.height : 0;
  const highest = Math.max(whole + 16 * area, cutsOut ? 32 * area : 0, next + old);
  const retained = Math.max(old, next);
  // The caller counts the photo with the new picture in the old one's place, and `retained`.
  const initial = Math.max(0, highest + old - next - retained) + CHECKS;
  return { retained, initial, replay: Math.min(old, next) + CHECKS };
}
