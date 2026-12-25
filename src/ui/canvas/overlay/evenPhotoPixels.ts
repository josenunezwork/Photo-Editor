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
 * smoothing blurs them all. So it is enlarged by the nearest whole number first, then smoothed to its size: the mix then
 * takes about one screen pixel, as on the canvas.
 *
 * The context's transform says where the picture's pixels lie, turned ones too; only those in view are enlarged.
 */
export function drawSquarePixels(shown: CanvasRenderingContext2D, picture: ImageBitmap | HTMLCanvasElement | OffscreenCanvas): void {
  const to = shown.getTransform(), from = to.inverse();
  const { width, height } = shown.canvas;
  const corners = [[0, 0], [width, 0], [0, height], [width, height]].map(([x, y]) => from.transformPoint({ x, y }));
  const across = corners.map((corner) => corner.x), down = corners.map((corner) => corner.y);
  const x = Math.max(0, Math.floor(Math.min(...across))), y = Math.max(0, Math.floor(Math.min(...down)));
  const w = Math.min(picture.width, Math.ceil(Math.max(...across))) - x;
  const h = Math.min(picture.height, Math.ceil(Math.max(...down))) - y;
  if (!(w > 0 && h > 0)) return;
  const squares = document.createElement('canvas');
  squares.width = w * Math.max(1, Math.round(Math.hypot(to.a, to.b)));
  squares.height = h * Math.max(1, Math.round(Math.hypot(to.c, to.d)));
  const enlarge = squares.getContext('2d');
  if (!enlarge) throw new Error('no 2D context');
  enlarge.imageSmoothingEnabled = false;
  enlarge.drawImage(picture, x, y, w, h, 0, 0, squares.width, squares.height);
  shown.drawImage(squares, x, y, w, h);
  squares.width = 0;
}

/** `at` is where the whole picture lies and `box` where the canvas does, see `wholeScreenPixelBox`. */
export function drawEvenPixels(canvas: HTMLCanvasElement, picture: HTMLCanvasElement, at: PictureBox, box: PictureBox, dpr: number): void {
  canvas.width = Math.round(box.width * dpr);
  canvas.height = Math.round(box.height * dpr);
  const shown = canvas.getContext('2d');
  if (!shown) throw new Error('no 2D context');
  shown.setTransform(at.width * dpr / picture.width, 0, 0, at.height * dpr / picture.height, (at.left - box.left) * dpr, (at.top - box.top) * dpr);
  drawSquarePixels(shown, picture);
}
