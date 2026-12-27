import type { HandNatural } from '@/lib/hand/contract';
import { rgbToOklab } from '@/lib/hand/naturalTint';
import { LINEAR } from '@/lib/hand/patch';
import type { HandPhoto } from '@/lib/hand/snapPath';
import { findFading, type Fading } from '@/lib/restoreOldPhoto/findFading';

export interface MaterialSwatch {
  readonly name: string;
  readonly hex: string;
}

export interface MaterialEntry {
  readonly id: HandNatural;
  readonly label: string;
  /** Six fitting colors for this material; skin spans the real human range from light to dark. */
  readonly swatches: readonly [MaterialSwatch, MaterialSwatch, MaterialSwatch, MaterialSwatch, MaterialSwatch, MaterialSwatch];
}

/** Plain names and six photographic fitting colors for every material the window offers. */
export const MATERIAL_CATALOG: readonly MaterialEntry[] = [
  {
    id: 'skin',
    label: 'Skin',
    swatches: [
      { name: 'Porcelain', hex: '#f0bda2' },
      { name: 'Fair warm', hex: '#e8a27c' },
      { name: 'Light olive', hex: '#d9a473' },
      { name: 'Golden tan', hex: '#c28458' },
      { name: 'Rich brown', hex: '#9a5b3b' },
      { name: 'Deep espresso', hex: '#70452f' },
    ],
  },
  {
    id: 'hair',
    label: 'Hair',
    swatches: [
      { name: 'Ash blonde', hex: '#c8b288' },
      { name: 'Golden blonde', hex: '#c9924a' },
      { name: 'Auburn', hex: '#944a2c' },
      { name: 'Chestnut', hex: '#6f4b34' },
      { name: 'Dark brown', hex: '#4f3828' },
      { name: 'Soft black', hex: '#3b3532' },
    ],
  },
  {
    id: 'wood',
    label: 'Wood',
    swatches: [
      { name: 'Pale birch', hex: '#ccb38d' },
      { name: 'Honey pine', hex: '#bf8d52' },
      { name: 'Warm oak', hex: '#9c6a3e' },
      { name: 'Red cedar', hex: '#8e4d33' },
      { name: 'Walnut', hex: '#6a4a2a' },
      { name: 'Driftwood', hex: '#8a8074' },
    ],
  },
  {
    id: 'leaves',
    label: 'Leaves',
    swatches: [
      { name: 'Spring green', hex: '#7b9a48' },
      { name: 'Soft sage', hex: '#6f8769' },
      { name: 'Meadow green', hex: '#5d7a3a' },
      { name: 'Deep forest', hex: '#3f5a35' },
      { name: 'Warm olive', hex: '#6e753c' },
      { name: 'Autumn russet', hex: '#9c5b34' },
    ],
  },
  {
    id: 'grass',
    label: 'Grass',
    swatches: [
      { name: 'Sunlit lawn', hex: '#779e49' },
      { name: 'Fresh grass', hex: '#598543' },
      { name: 'Deep meadow', hex: '#3d693a' },
      { name: 'Moss green', hex: '#4a6b4f' },
      { name: 'Dry olive', hex: '#7c8044' },
      { name: 'Late summer', hex: '#9b8b53' },
    ],
  },
  {
    id: 'sky',
    label: 'Sky',
    swatches: [
      { name: 'Clear blue', hex: '#6799cc' },
      { name: 'Pale morning', hex: '#b3c5d4' },
      { name: 'Deep summer', hex: '#4a7bb5' },
      { name: 'Hazy slate', hex: '#8398ad' },
      { name: 'Warm dusk', hex: '#a993a8' },
      { name: 'Golden hour', hex: '#cfa97c' },
    ],
  },
  {
    id: 'brick',
    label: 'Brick',
    swatches: [
      { name: 'Terracotta', hex: '#a85741' },
      { name: 'Aged red', hex: '#8a4238' },
      { name: 'Warm clay', hex: '#b36b48' },
      { name: 'Ochre brick', hex: '#b08651' },
      { name: 'Weathered brown', hex: '#785544' },
      { name: 'Pale sandstone', hex: '#b8a186' },
    ],
  },
  {
    id: 'denim',
    label: 'Denim',
    swatches: [
      { name: 'Washed sky', hex: '#7c9bbf' },
      { name: 'Faded blue', hex: '#5f80a8' },
      { name: 'Classic indigo', hex: '#3e5e8a' },
      { name: 'Deep navy', hex: '#2f4566' },
      { name: 'Slate teal', hex: '#496e7d' },
      { name: 'Charcoal', hex: '#4e5663' },
    ],
  },
  {
    id: 'wool',
    label: 'Cloth',
    swatches: [
      { name: 'Oatmeal', hex: '#b8a995' },
      { name: 'Warm camel', hex: '#b08659' },
      { name: 'Sage tweed', hex: '#6d7a69' },
      { name: 'Red', hex: '#b5403a' },
      { name: 'Burgundy', hex: '#7d3b42' },
      { name: 'Navy wool', hex: '#3a4763' },
    ],
  },
  {
    id: 'paper',
    label: 'Paper',
    swatches: [
      { name: 'Warm cream', hex: '#cfc4b0' },
      { name: 'Parchment', hex: '#c7b28f' },
      { name: 'Cool white', hex: '#c2c8cf' },
      { name: 'Newsprint', hex: '#b5b0a4' },
      { name: 'Kraft tan', hex: '#ab8f6b' },
      { name: 'Soft blush', hex: '#cab4b0' },
    ],
  },
  {
    id: 'wall',
    label: 'Wall',
    swatches: [
      { name: 'Warm white', hex: '#d8cfbf' },
      { name: 'Soft cream', hex: '#d9c49a' },
      { name: 'Clay', hex: '#c08362' },
      { name: 'Sage', hex: '#8d9a80' },
      { name: 'Dusty blue', hex: '#8a9fb0' },
      { name: 'Old rose', hex: '#bf938a' },
    ],
  },
  {
    id: 'water',
    label: 'Water',
    swatches: [
      { name: 'Sea gray', hex: '#8a9ca3' },
      { name: 'Sea green', hex: '#6d9793' },
      { name: 'Clear blue', hex: '#6e93a8' },
      { name: 'Deep lake', hex: '#46636e' },
      { name: 'Turquoise', hex: '#5ba7a6' },
      { name: 'River brown', hex: '#8a8065' },
    ],
  },
  {
    id: 'stone',
    label: 'Stone',
    swatches: [
      { name: 'Pale sand', hex: '#cdb891' },
      { name: 'Wet sand', hex: '#a68a66' },
      { name: 'Granite', hex: '#8f8c88' },
      { name: 'Slate', hex: '#6f7880' },
      { name: 'Sandstone', hex: '#b99570' },
      { name: 'Dark earth', hex: '#6d5644' },
    ],
  },
  {
    id: 'metal',
    label: 'Metal',
    swatches: [
      { name: 'Brushed silver', hex: '#a8adb5' },
      { name: 'Cool steel', hex: '#8191a3' },
      { name: 'Warm pewter', hex: '#948e87' },
      { name: 'Warm brass', hex: '#b0965d' },
      { name: 'Aged copper', hex: '#a36b4d' },
      { name: 'Dark iron', hex: '#5e6570' },
    ],
  },
];

const BY_ID = new Map<HandNatural, MaterialEntry>(MATERIAL_CATALOG.map((entry) => [entry.id, entry]));

export const materialEntry = (id: HandNatural): MaterialEntry => BY_ID.get(id)!;

export const materialLabel = (id: HandNatural | null): string => (id ? materialEntry(id).label : 'Color');

/** Parses `#rrggbb` to linear sRGB (0..1). */
export function hexToLinearRgb(hex: string): readonly [number, number, number] {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  if (!match) return [LINEAR[160]!, LINEAR[140]!, LINEAR[120]!];
  return [LINEAR[parseInt(match[1]!, 16)]!, LINEAR[parseInt(match[2]!, 16)]!, LINEAR[parseInt(match[3]!, 16)]!];
}

/**
 * How far colors may stray from the one tint that each tone of a print has. Measured: at most 0.0058 on eleven aged
 * prints with dust and scratches, 0.0080 and more on color photos in beige rooms and evening light.
 */
const ONE_TINT = 0.0068;

/** Whether the photo has colors of its own. All of a black-and-white print has one tint for each tone, however yellow. */
function hasOwnColor({ width, height, data }: HandPhoto): boolean {
  const step = Math.max(1, Math.floor(Math.sqrt(width * height / 30_000)));
  const tones: [number, number][][] = Array.from({ length: 12 }, () => []);
  for (let y = 0; y < height; y += step) for (let x = 0; x < width; x += step) {
    const p = (y * width + x) * 4;
    if (data[p + 3]! < 128) continue;
    const [L, a, b] = rgbToOklab(LINEAR[data[p]!]!, LINEAR[data[p + 1]!]!, LINEAR[data[p + 2]!]!);
    tones[Math.max(0, Math.min(11, Math.floor(L * 12)))]!.push([a, b]);
  }
  const at = (list: number[], share: number) => list.sort((one, other) => one - other)[Math.floor((list.length - 1) * share)] ?? 0;
  const strays: number[] = [];
  for (const tone of tones) {
    if (tone.length < 8) continue;
    const middleA = at(tone.map(([a]) => a), 0.5), middleB = at(tone.map(([, b]) => b), 0.5);
    for (const [a, b] of tone) strays.push(Math.hypot(a - middleA, b - middleB));
  }
  return at(strays, 0.95) > ONE_TINT;
}

/**
 * Checks whether an old photo carries a yellowed or sepia paper cast, using `findFading` plus a broad sepia check
 * for heavily toned or scratched monochrome prints. Also produces a clean luminance-matched neutral copy to color over.
 * Evening light on sand looks like that cast too, so with `hasColor` nothing may be taken away before the person says so.
 */
export function inspectOldPaperTone(photo: HandPhoto): { readonly hasPaperTone: boolean; readonly hasColor: boolean; readonly neutral: HandPhoto; readonly fading: Fading } {
  const { width, height, data } = photo;
  const fading = findFading({ width, height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) }, false);
  let hasPaperTone = Boolean(fading.isMonochrome && fading.yellowing);

  if (!hasPaperTone) {
    // Also catch deep sepia or warm/cool toned B&W prints whose scratches push `findFading`'s strict monochrome test.
    const step = Math.max(1, Math.floor(Math.sqrt(width * height / 12_000)));
    let sumA = 0, sumB = 0, count = 0;
    const angles: number[] = [];
    for (let y = 0; y < height; y += step) for (let x = 0; x < width; x += step) {
      const p = (y * width + x) * 4;
      if (data[p + 3]! < 128) continue;
      const [L, a, b] = rgbToOklab(LINEAR[data[p]!]!, LINEAR[data[p + 1]!]!, LINEAR[data[p + 2]!]!);
      if (L < 0.08 || L > 0.96) continue;
      sumA += a; sumB += b; count += 1;
      if (Math.hypot(a, b) > 0.015) angles.push(Math.atan2(b, a));
    }
    if (count > 20) {
      const meanA = sumA / count, meanB = sumB / count, meanC = Math.hypot(meanA, meanB);
      if (meanC > 0.015) {
        const meanAng = Math.atan2(meanB, meanA);
        let close = 0;
        for (const ang of angles) {
          let diff = Math.abs(ang - meanAng);
          if (diff > Math.PI) diff = 2 * Math.PI - diff;
          if (diff < 0.45) close += 1;
        }
        // Almost every chromatic pixel shares the same sepia/paper hue -> old paper tone.
        if (angles.length > 0 && close / angles.length > 0.82) hasPaperTone = true;
      }
    }
  }

  // Exact Rec.709 neutral grayscale copy: removes paper cast without touching linear luminance.
  const neutralData = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3]!;
    if (!a) continue;
    const Y = LINEAR[data[i]!]! * 0.2126 + LINEAR[data[i + 1]!]! * 0.7152 + LINEAR[data[i + 2]!]! * 0.0722;
    const srgb = Y <= 0.0031308 ? Math.round(Y * 12.92 * 255) : Math.round((1.055 * (Y ** (1 / 2.4)) - 0.055) * 255);
    const v = Math.max(0, Math.min(255, srgb));
    neutralData[i] = v; neutralData[i + 1] = v; neutralData[i + 2] = v; neutralData[i + 3] = a;
  }
  return { hasPaperTone, hasColor: hasOwnColor(photo), neutral: { width, height, data: neutralData }, fading };
}
