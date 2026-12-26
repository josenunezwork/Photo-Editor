import { detectAttachedObjectShadow } from '@/lib/automation/generalImage/objectShadowGrounding';
import { linearLuma709, srgbToLinear } from '@/lib/color/color';
import { dilate, erode } from '@/lib/marketplace/morphology';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { ensureFeatheredAreaMask } from '@/lib/selection/areaMaskFeather';
import type { OtherPhoto } from '@/ui/dialogs/add-from-photo-lazy/otherPhoto';
import type { CutThing } from '@/ui/dialogs/add-from-photo-lazy/otherPhoto.worker';

/** Long side of the picture a shadow is looked for in. */
const LOOK_EDGE = 1024;
/** Of its pixels: how far a shadow's faint edge reaches on, and how wide a gap in it is closed. */
const FAINT = 10, GAP = 24;
/** Fewest pixels of the photo that are looked at as a shadow. */
const LEAST = 64;
/** Most of the light that a shadow leaves the ground, and by how much that may differ from one color to another. */
const LEFT = 0.92, TINT = 0.2;
/** Where so much of the light is left, it is as light as the ground; share of a shadow that must be darker. */
const LIT = 0.97, DARKER = 0.9;
/** The ground under a shadow is even: its darkest fifth has at least this share of the light of its lightest. On a rock or a towel dark places are no shadow. */
const EVEN = 0.65;

const LINEAR = Float32Array.from({ length: 256 }, (_, code) => srgbToLinear(code / 255));

/** What may be shadow, over a small picture of the photo: 2 where it was found, 1 at its faint edge and in its gaps. One pixel stands for `zoom` of the photo's. */
export interface MayBeShadow { readonly mask: Uint8Array; readonly width: number; readonly height: number; readonly zoom: number }

/** What is darker than the ground round the thing and touches it: its shadow, or something else that is dark. */
export function darkBeside(photo: OtherPhoto, cut: CutThing, photoWidth: number): MayBeShadow | null {
  const source = photo.read(LOOK_EDGE), { height, width } = source, zoom = photoWidth / width;
  const core = new Uint8Array(width * height).map((_, i) => {
    const column = i % width, x = Math.floor((column + 0.5) * zoom) - cut.at.x, y = Math.floor(((i - column) / width + 0.5) * zoom) - cut.at.y;
    return x >= 0 && y >= 0 && x < cut.width && y < cut.height && cut.mask[y * cut.width + x]! >= 0.5 ? 255 : 0;
  });
  const found = detectAttachedObjectShadow({ source, core, bound: null, protectedMask: null });
  if (!found) return null;
  const both = found.mask.map((value, i) => Number(value > 0 || core[i]! > 0));
  // Closing its gaps takes a strip off at the photo's own edge.
  const closed = erode(dilate(both, width, height, GAP), width, height, GAP - FAINT), faint = dilate(both, width, height, FAINT);
  return { mask: closed.map((on, i) => (on || faint[i] ? 1 + Number(found.mask[i]! > 0) : 0)), width, height, zoom };
}

/**
 * The parts of `dark` in which the photo is the ground that was drawn there, only darker; a dark sofa behind the thing is
 * drawn as dark as it is. `mask` is 0 or 1, `strength` the share of the light that is taken, and `all` tells whether every
 * part was shadow. All planes are `w` by `h`; `soft` is as many pixels as even out the grain.
 */
export function shadowIn(dark: Uint8Array, thing: Uint8Array, photo: Uint8Array, ground: Uint8Array, w: number, h: number, soft: number): { mask: Uint8Array; strength: Float32Array; all: boolean } {
  const smooth = (plane: Float32Array) => ensureFeatheredAreaMask(plane, w, h, { featherRadiusPx: soft });
  // Read beside the thing, and so carried on under its edge from there.
  const light = (data: Uint8Array) => smooth(Float32Array.from(thing, (on, i) => (on ? 0 : linearLuma709(LINEAR[data[i * 4]!]!, LINEAR[data[i * 4 + 1]!]!, LINEAR[data[i * 4 + 2]!]!))));
  const was = light(photo), lit = light(ground), left = was.map((value, i) => (lit[i]! > 0 ? value / lit[i]! : 1));
  const { components, labels } = labelComponents(dark, w, h), seen = components.map(() => ({ darker: 0, ground: [0, 0, 0], light: [] as number[], photo: [0, 0, 0] }));
  for (let i = 0; i < dark.length; i += 1) if (dark[i] === 2) {
    const part = seen[labels[i]! - 1]!;
    part.light.push(lit[i]!);
    if (left[i]! < LIT) part.darker += 1;
    for (let c = 0; c < 3; c += 1) { part.photo[c]! += LINEAR[photo[i * 4 + c]!]!; part.ground[c]! += LINEAR[ground[i * 4 + c]!]!; }
  }
  const sure = components.map((component, at) => {
    const part = seen[at]!, pixels = part.light.length;
    if (component.pixels < LEAST) return true;
    if (pixels < LEAST) return false;
    const share = part.photo.map((sum, c) => sum / Math.max(1e-6, part.ground[c]!)), sorted = part.light.sort((a, b) => a - b);
    return sorted[Math.floor(pixels * 0.2)]! >= sorted[Math.floor(pixels * 0.8)]! * EVEN
      && part.darker >= pixels * DARKER && Math.max(...share) <= LEFT && Math.max(...share) - Math.min(...share) <= TINT;
  });
  const mask = dark.map((on, i) => Number(on > 0 && sure[labels[i]! - 1]!)), any = mask.includes(1), edge = smooth(Float32Array.from(mask, (on, i) => (any ? on | thing[i]! : 0)));
  return { mask, strength: left.map((share, i) => Math.max(0, 1 - share) * edge[i]!), all: sure.every(Boolean) };
}
