/** Reuses one 2D OffscreenCanvas across region reads, clearing before same-size reuse so alpha never ghosts. */

export interface PixelReadContext {
  imageSmoothingEnabled: boolean;
  imageSmoothingQuality: ImageSmoothingQuality;
  clearRect: (x: number, y: number, w: number, h: number) => void;
  drawImage: (
    image: CanvasImageSource,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    dx: number,
    dy: number,
    dw: number,
    dh: number,
  ) => void;
  getImageData: (x: number, y: number, w: number, h: number) => { readonly data: Uint8ClampedArray };
}

export interface PixelReadSurface {
  width: number;
  height: number;
  getContext: (type: '2d', options: { readonly colorSpace: 'srgb'; readonly willReadFrequently: true }) => PixelReadContext | null;
}

export type BitmapPixelReader = (
  source: CanvasImageSource,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  dstW: number,
  dstH: number,
) => Uint8Array;

export function createBitmapPixelReader(
  makeSurface: (w: number, h: number) => PixelReadSurface = (w, h) => new OffscreenCanvas(w, h) as unknown as PixelReadSurface,
): BitmapPixelReader {
  let surface: PixelReadSurface | null = null;
  let ctx: PixelReadContext | null = null;
  return (source, sx, sy, sw, sh, dstW, dstH) => {
    if (!surface || !ctx) {
      surface = makeSurface(dstW, dstH);
      ctx = surface.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
      if (!ctx) throw new Error('Something went wrong. Try again.');
    } else if (surface.width !== dstW || surface.height !== dstH) {
      surface.width = dstW;
      surface.height = dstH;
    } else {
      // Same-size reuse retains the prior tile's pixels; clear first so transparent PNG/WebP areas never ghost.
      ctx.clearRect(0, 0, dstW, dstH);
    }
    const scaling = dstW !== sw || dstH !== sh;
    ctx.imageSmoothingEnabled = scaling;
    if (scaling) ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, sx, sy, sw, sh, 0, 0, dstW, dstH);
    const data = ctx.getImageData(0, 0, dstW, dstH).data;
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  };
}
