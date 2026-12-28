import { middle, paperOfPhoto, quietPatches, type PhotoPaper } from '@/lib/automation/agent/creativePartner/regions/paperOfPhoto';
import { relightPaper } from '@/lib/automation/agent/creativePartner/regions/relightPaper';
import type { SetMatchRedraw } from '@/lib/automation/agent/creativePartner/setPhotoGeometry';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { downsamplePixelBuffer } from '@/lib/image/downsamplePixelBuffer';
import { carryBackdropOn, evenTowardFrame } from './carryBackdropOn';

type Size = Readonly<{ width: number; height: number }>;
type Frame = Readonly<{ x: number; y: number; width: number; height: number; redraw?: SetMatchRedraw }>;

/** The size the measurement read the paper at; the same size here finds the same paper. */
const PAPER_EDGE = 320;

/** The photo's paper color at its edge, read as the measurement read it: any other start can find another paper. */
function edgeColor(photo: Size & { readonly data: Uint8Array }): [number, number, number] {
  const patches = quietPatches(photo);
  return [0, 1, 2].map(c => middle(patches.map(({ rgb }) => rgb[c]!))) as [number, number, number];
}

/** How far the product keeps from the left, top, right and bottom side, in pixels of the small picture. */
function roomBeside({ outline, width, height }: PhotoPaper): number[] {
  let left = width, top = height, right = 0, bottom = 0;
  for (let i = 0; i < outline.length; i += 1) if (outline[i]) { const x = i % width, y = (i - x) / width; left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1); }
  return [left, top, width - right, height - bottom];
}

/** The photo in a frame, with its paper lit to the set's color and its product turned upright; each pixel is sampled at most once. `torn` when that shows. */
export function redrawForSet(rgba: Uint8Array, size: Size, { x, y, width, height, redraw }: Frame): { readonly data: Uint8Array; readonly torn: boolean } {
  let photo = rgba, torn = false;
  if (redraw?.paper) {
    const pixels = downsamplePixelBuffer({ ...size, data: rgba }, PAPER_EDGE), small = { width: pixels.width, height: pixels.height, data: new Uint8Array(pixels.data) };
    const paper = paperOfPhoto(small, edgeColor(small));
    // The measurement found one smooth paper in these very pixels, so this holds for a photo that changed since only.
    if (!paper) throw new Error('The backdrop of this photo could not be read again.');
    ({ data: photo, torn } = relightPaper(rgba, size, small, paper, redraw.paper));
    evenTowardFrame(photo, size, { x, y, width, height }, redraw.paper, roomBeside(paper).map(share => share * size.width / small.width));
  }
  if (!redraw?.turnMillidegrees) return { data: carryBackdropOn(photo, size, { x, y, width, height }), torn };
  const angle = redraw.turnMillidegrees * Math.PI / 180_000, cos = Math.cos(angle), sin = Math.sin(angle), midX = redraw.aboutX * size.width, midY = redraw.aboutY * size.height;
  // The corners of the frame, turned back, reach a little past it: the paper is carried on that far first.
  const corners = [[x, y], [x + width, y], [x, y + height], [x + width, y + height]].map(([px, py]) => [midX + (px! - midX) * cos + (py! - midY) * sin, midY - (px! - midX) * sin + (py! - midY) * cos] as const);
  const left = Math.floor(Math.min(...corners.map(c => c[0]))) - 2, top = Math.floor(Math.min(...corners.map(c => c[1]))) - 2;
  const wide = { x: left, y: top, width: Math.ceil(Math.max(...corners.map(c => c[0]))) + 2 - left, height: Math.ceil(Math.max(...corners.map(c => c[1]))) + 2 - top };
  const from = carryBackdropOn(photo, size, wide), out = new Uint8Array(width * height * 4);
  const linear = Float32Array.from({ length: 256 }, (_, value) => srgbToLinearChannel(value / 255)), byte = Uint8Array.from({ length: 4097 }, (_, i) => Math.round(linearToSrgbChannel(i / 4096) * 255));
  for (let j = 0, p = 0; j < height; j += 1) for (let i = 0; i < width; i += 1, p += 4) {
    const dx = x + i + 0.5 - midX, dy = y + j + 0.5 - midY, u = midX + dx * cos + dy * sin - 0.5 - left, v = midY - dx * sin + dy * cos - 0.5 - top;
    const x0 = Math.floor(u), y0 = Math.floor(v), fx = u - x0, fy = v - y0, q = (y0 * wide.width + x0) * 4, below = q + wide.width * 4;
    for (let c = 0; c < 3; c += 1) out[p + c] = byte[Math.round(((linear[from[q + c]!]! * (1 - fx) + linear[from[q + 4 + c]!]! * fx) * (1 - fy) + (linear[from[below + c]!]! * (1 - fx) + linear[from[below + 4 + c]!]! * fx) * fy) * 4096)]!;
    out[p + 3] = 255;
  }
  return { data: out, torn };
}
