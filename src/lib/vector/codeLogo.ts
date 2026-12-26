/**
 * The logo in the middle of a QR code. A layer is drawn at once, but a picture opens only with a wait, so the logos of the
 * open photos are kept open here (`openCodeLogos`, when a photo opens) and drawn from here.
 */
import { CODE_FRAME } from '@/model/VectorCode';
import type { VectorContent } from '@/model/VectorContent';

const KEPT = 32;
const logos = new Map<string, CanvasImageSource>();

export function keepCodeLogo(dataUrl: string, picture: CanvasImageSource): void {
  logos.set(dataUrl, picture);
  if (logos.size > KEPT) logos.delete(logos.keys().next().value!);
}

async function openCodeLogo(dataUrl: string): Promise<void> {
  if (logos.has(dataUrl) || typeof Image === 'undefined') return;
  const picture = new Image();
  picture.src = dataUrl;
  // A picture that cannot be opened leaves the code without its logo; the code still reads.
  await picture.decode().then(() => keepCodeLogo(dataUrl, picture), () => undefined);
}

export async function openCodeLogos(layers: readonly { readonly vector?: VectorContent }[]): Promise<void> {
  const wanted = new Set(layers.flatMap(({ vector }) => vector?.code?.logo?.dataUrl ?? []));
  if (wanted.size > 0) await Promise.all([...wanted].map(openCodeLogo));
}

/** The room of a logo in shares of the code's side: the same area for every shape, so a wide name is not made tiny. */
export function codeLogoShare(ratio: number): { readonly w: number; readonly h: number } {
  const stretch = Math.max(ratio, 1 / ratio);
  const long = Math.min(0.44, 0.24 * Math.sqrt(stretch));
  return ratio >= 1 ? { w: long, h: long / stretch } : { w: long / stretch, h: long };
}

/** Where the logo stands among the shapes: in the middle of the three corner marks. Null for a code without one. */
export function codeLogoRect(content: VectorContent): { readonly x: number; readonly y: number; readonly w: number; readonly h: number } | null {
  const logo = content.code?.logo;
  const marks = logo && content.shapes.find((shape) => shape.id === CODE_FRAME)?.path.subpaths.flatMap((subpath) => subpath.anchors);
  if (!marks?.length) return null;
  const xs = marks.map((point) => point.x), ys = marks.map((point) => point.y);
  const left = Math.min(...xs), top = Math.min(...ys), side = Math.max(...xs) - left;
  const share = codeLogoShare(logo!.ratio), w = share.w * side, h = share.h * side;
  return { x: left + (side - w) / 2, y: top + (side - h) / 2, w, h };
}

export function paintCodeLogo(ctx: CanvasRenderingContext2D, content: VectorContent): void {
  const rect = codeLogoRect(content);
  const picture = rect && logos.get(content.code!.logo!.dataUrl);
  if (!rect || !picture) return;
  ctx.globalAlpha = 1;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(picture, rect.x, rect.y, rect.w, rect.h);
}
