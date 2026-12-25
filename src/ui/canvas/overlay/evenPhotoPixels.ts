/** CSS pixels from the top-left corner of the area the photo is shown in. */
export interface PictureBox { readonly left: number; readonly top: number; readonly width: number; readonly height: number }

/** The box grown to whole screen pixels, so that a canvas with as many pixels is shown exactly as it was drawn. */
export function wholeScreenPixelBox({ left, top, width, height }: PictureBox, dpr: number): PictureBox {
  const x = Math.floor(left * dpr) / dpr, y = Math.floor(top * dpr) / dpr;
  return { left: x, top: y, width: Math.ceil((left + width) * dpr) / dpr - x, height: Math.ceil((top + height) * dpr) / dpr - y };
}

/**
 * Draws a picture as the canvas shows the photo between whole zooms (`crispPan.ts`): its pixels stay squares, and a screen
 * pixel where two of them meet is their mix. In CSS, `pixelated` makes some of them a screen pixel wider than others, and
 * smoothing blurs them all. So it is enlarged by the next whole number first, then drawn a little smaller.
 *
 * `at` is where the whole picture lies and `box` where the canvas does, see `wholeScreenPixelBox`.
 */
export function drawEvenPixels(canvas: HTMLCanvasElement, picture: HTMLCanvasElement, at: PictureBox, box: PictureBox, dpr: number): void {
  canvas.width = Math.round(box.width * dpr);
  canvas.height = Math.round(box.height * dpr);
  const wide = at.width * dpr / picture.width, high = at.height * dpr / picture.height;
  const left = (at.left - box.left) * dpr, top = (at.top - box.top) * dpr;
  const x = Math.max(0, Math.floor(-left / wide)), y = Math.max(0, Math.floor(-top / high));
  const w = Math.min(picture.width, Math.ceil((canvas.width - left) / wide)) - x;
  const h = Math.min(picture.height, Math.ceil((canvas.height - top) / high)) - y;
  if (!(w > 0 && h > 0)) return;
  const squares = document.createElement('canvas');
  squares.width = w * Math.ceil(wide);
  squares.height = h * Math.ceil(high);
  const enlarge = squares.getContext('2d'), shown = canvas.getContext('2d');
  if (!enlarge || !shown) throw new Error('no 2D context');
  enlarge.imageSmoothingEnabled = false;
  enlarge.drawImage(picture, x, y, w, h, 0, 0, squares.width, squares.height);
  shown.drawImage(squares, left + x * wide, top + y * high, w * wide, h * high);
  squares.width = 0;
}
