/** What would keep a code from being scanned, said in plain words, with one change that puts it right. */
import { linearLuma709, srgbToLinear } from '@/lib/color/color';
import { colorContrastRatio } from '@/lib/color/colorContrast';
import type { VectorCodeSpec } from '@/model/VectorCode';

import { codeOver, readCode, seenByHand, type RgbaImage } from './codeReader';
import type { BuiltCode } from './codeVector';

export type CodeLook = Pick<VectorCodeSpec, 'background' | 'backgroundEnabled' | 'dotStyle' | 'eyeStyle' | 'foreground' | 'logo'>;

export interface CodeFix {
  readonly label: string;
  readonly look?: Partial<CodeLook>;
  /** The new width on the photo, in photo pixels. */
  readonly width?: number;
}

export interface CodeProblem {
  readonly message: string;
  /** Null when nothing in the window can help. */
  readonly fix: CodeFix | null;
}

export interface CodeOnPhotoReading {
  readonly spec: VectorCodeSpec;
  readonly built: Pick<BuiltCode, 'dots' | 'payload'>;
  /** In photo pixels, as is `room`, the widest it can be on this photo. */
  readonly width: number;
  readonly room: number;
  readonly dpi: number;
  /** A part of the code lies outside the photo. */
  readonly cutOff: boolean;
  /** The code alone, drawn as large as it is worth checking or how to draw it: not needed when an earlier check already fails. */
  readonly drawn: RgbaImage | (() => RgbaImage);
  /** The photo beneath it at the same size; null when the code has a background of its own. */
  readonly beneath: RgbaImage | null;
}

/** Ink and paper this far apart are read by any phone. */
export const CODE_CONTRAST = 4.5;
const PLAIN = { background: '#ffffff', backgroundEnabled: true, dotStyle: 'square', eyeStyle: 'square', foreground: '#000000' } as const;

const lightness = (hex: string) => colorContrastRatio(hex, '#000000');
/** Each step of a channel in linear light: a photo is read pixel by pixel, too often to write each color down first. */
const LINEAR = Float64Array.from({ length: 256 }, (_, step) => srgbToLinear(step / 255));

/** The share of the photo that comes too near to the ink, and whether most of it is darker than the ink. */
function photoAgainst(ink: string, { data }: RgbaImage): { readonly hides: number; readonly darker: number } {
  const inkLight = lightness(ink);
  let hides = 0, darker = 0, seen = 0;
  // Every 23rd pixel is plenty, and an odd step does not walk down one column.
  for (let at = 0; at < data.length; at += 4 * 23, seen += 1) {
    // On the same scale as `lightness`: how many times black.
    const under = (linearLuma709(LINEAR[data[at]!]!, LINEAR[data[at + 1]!]!, LINEAR[data[at + 2]!]!) + 0.05) / 0.05;
    if (Math.max(inkLight, under) / Math.min(inkLight, under) < 3) hides += 1;
    if (under < inkLight) darker += 1;
  }
  return { hides: hides / seen, darker: darker / seen };
}

/** The first thing to put right, or null when the code reads well, also out of focus and at a slant. */
export function codeProblem({ spec, built, width, room, dpi, cutOff, drawn, beneath }: CodeOnPhotoReading): CodeProblem | null {
  const { background, backgroundEnabled, foreground, kind } = spec;
  const marks = kind === 'qr' ? 'dots' : 'bars';
  if (cutOff) return { message: 'Part of the code is outside the photo.', fix: { label: 'Move It Inside', width } };

  const photo = backgroundEnabled || !beneath ? null : photoAgainst(foreground, beneath);
  if (photo ? photo.darker > 0.5 : backgroundEnabled && lightness(foreground) > lightness(background)) {
    return {
      message: `Many phones cannot read light ${marks} on a dark background.`,
      fix: photo ? { label: 'Use Black on White', look: { ...PLAIN, dotStyle: spec.dotStyle, eyeStyle: spec.eyeStyle } }
        : { label: 'Swap Colors', look: { background: foreground, foreground: background } },
    };
  }
  if (backgroundEnabled && colorContrastRatio(foreground, background) < CODE_CONTRAST) {
    return { message: 'The two colors are too alike to scan.', fix: { label: 'Use Black on White', look: { background: '#ffffff', foreground: '#000000' } } };
  }
  if (photo && photo.hides > 0.08) {
    return { message: `The photo shows between the ${marks} and hides them.`, fix: { label: 'Add Background', look: { backgroundEnabled: true } } };
  }

  const least = kind === 'qr' ? { px: spec.dotStyle === 'round' || spec.logo ? 4 : 3, mm: 0.33 } : { px: 2, mm: 0.25 };
  const needed = Math.ceil(built.dots * Math.max(least.px, (least.mm * dpi) / 25.4));
  if (width < needed - 1) {
    const larger = Math.min(needed, room);
    return {
      message: width < built.dots * least.px ? 'Too small to scan.' : `Too small to scan when printed: ${Math.round((width / dpi) * 25.4).toString()} mm wide.`,
      fix: larger > width + 1 ? { label: 'Make It Larger', width: larger } : null,
    };
  }

  const seen = codeOver(typeof drawn === 'function' ? drawn() : drawn, beneath);
  const reads = readCode(kind, seen) === built.payload;
  if (reads && readCode(kind, seenByHand(kind, seen)) === built.payload) return null;
  const isPlain = Object.entries(PLAIN).every(([name, value]) => (spec[name as keyof typeof PLAIN] ?? value) === value);
  return {
    message: reads ? 'It does not scan when it is blurred or tilted.' : 'It does not scan like this.',
    fix: !isPlain ? { label: 'Make It Plainer', look: PLAIN }
      : spec.logo ? { label: 'Remove Logo', look: { logo: undefined } }
        : room > width * 1.1 ? { label: 'Make It Larger', width: Math.min(room, width * 1.3) } : null,
  };
}
