// Background colour words shared by Ask's requests and the batch pipeline.

/**
 * A background colour named in words: a solid sRGB8 colour or a transparent cut-out. `isWhiteStudio`
 * marks white, plain and studio wishes (eligible for gentle near-white clean-up rather than a fill).
 */
export interface NamedBackgroundColour {
  readonly kind: 'solid' | 'transparent';
  readonly rgb: readonly [number, number, number];
  readonly label: string;
  readonly isWhiteStudio: boolean;
}

const NAMED_BACKGROUND_COLOURS: Readonly<Record<string, Readonly<{ rgb: readonly [number, number, number]; label: string; whiteStudio?: boolean }>>> = Object.freeze({
  white: { rgb: [255, 255, 255], label: 'White', whiteStudio: true },
  'pure white': { rgb: [255, 255, 255], label: 'White', whiteStudio: true },
  'clean white': { rgb: [255, 255, 255], label: 'White', whiteStudio: true },
  'studio white': { rgb: [255, 255, 255], label: 'White', whiteStudio: true },
  plain: { rgb: [255, 255, 255], label: 'White', whiteStudio: true },
  'clean studio': { rgb: [255, 255, 255], label: 'White', whiteStudio: true },
  studio: { rgb: [255, 255, 255], label: 'White', whiteStudio: true },
  'off white': { rgb: [247, 244, 237], label: 'Off-white' },
  'off-white': { rgb: [247, 244, 237], label: 'Off-white' },
  'warm white': { rgb: [248, 244, 236], label: 'Warm white' },
  cream: { rgb: [247, 241, 227], label: 'Cream' },
  ivory: { rgb: [250, 247, 237], label: 'Ivory' },
  black: { rgb: [0, 0, 0], label: 'Black' },
  'pure black': { rgb: [0, 0, 0], label: 'Black' },
  'jet black': { rgb: [0, 0, 0], label: 'Black' },
  grey: { rgb: [158, 162, 168], label: 'Grey' },
  gray: { rgb: [158, 162, 168], label: 'Grey' },
  'neutral grey': { rgb: [158, 162, 168], label: 'Grey' },
  'neutral gray': { rgb: [158, 162, 168], label: 'Grey' },
  'mid grey': { rgb: [158, 162, 168], label: 'Grey' },
  'mid gray': { rgb: [158, 162, 168], label: 'Grey' },
  'light grey': { rgb: [226, 228, 231], label: 'Light grey' },
  'light gray': { rgb: [226, 228, 231], label: 'Light grey' },
  'pale grey': { rgb: [232, 234, 237], label: 'Light grey' },
  'pale gray': { rgb: [232, 234, 237], label: 'Light grey' },
  'dark grey': { rgb: [58, 61, 66], label: 'Dark grey' },
  'dark gray': { rgb: [58, 61, 66], label: 'Dark grey' },
  charcoal: { rgb: [52, 55, 60], label: 'Charcoal' },
  silver: { rgb: [206, 210, 216], label: 'Silver' },
  red: { rgb: [214, 48, 49], label: 'Red' },
  blue: { rgb: [45, 114, 210], label: 'Blue' },
  navy: { rgb: [24, 44, 97], label: 'Navy' },
  'navy blue': { rgb: [24, 44, 97], label: 'Navy' },
  'sky blue': { rgb: [135, 196, 244], label: 'Sky blue' },
  green: { rgb: [46, 158, 91], label: 'Green' },
  olive: { rgb: [112, 128, 68], label: 'Olive' },
  mint: { rgb: [168, 230, 207], label: 'Mint' },
  yellow: { rgb: [245, 203, 66], label: 'Yellow' },
  gold: { rgb: [212, 175, 55], label: 'Gold' },
  orange: { rgb: [235, 122, 42], label: 'Orange' },
  coral: { rgb: [240, 118, 102], label: 'Coral' },
  peach: { rgb: [248, 200, 168], label: 'Peach' },
  purple: { rgb: [132, 82, 199], label: 'Purple' },
  violet: { rgb: [138, 92, 212], label: 'Violet' },
  lavender: { rgb: [202, 184, 235], label: 'Lavender' },
  pink: { rgb: [232, 122, 168], label: 'Pink' },
  magenta: { rgb: [204, 52, 139], label: 'Magenta' },
  rose: { rgb: [224, 102, 132], label: 'Rose' },
  teal: { rgb: [38, 156, 148], label: 'Teal' },
  cyan: { rgb: [38, 182, 204], label: 'Cyan' },
  turquoise: { rgb: [52, 192, 184], label: 'Turquoise' },
  brown: { rgb: [124, 82, 52], label: 'Brown' },
  beige: { rgb: [228, 213, 189], label: 'Beige' },
  tan: { rgb: [210, 180, 140], label: 'Tan' },
  sand: { rgb: [226, 212, 186], label: 'Sand' },
});

export function resolveBackgroundColourName(raw: string): NamedBackgroundColour | null {
  const cleaned = raw.trim().replace(/^a /u, '').replace(/ colou?r$/u, '').trim();
  if (cleaned === 'transparent' || cleaned === 'clear' || cleaned === 'alpha' || cleaned === 'png') {
    return Object.freeze({ kind: 'transparent', rgb: Object.freeze([0, 0, 0] as const), label: 'Transparent', isWhiteStudio: false });
  }
  const exact = NAMED_BACKGROUND_COLOURS[cleaned];
  if (exact) {
    return Object.freeze({
      kind: 'solid',
      rgb: Object.freeze([exact.rgb[0], exact.rgb[1], exact.rgb[2]] as const),
      label: exact.label,
      isWhiteStudio: exact.whiteStudio === true,
    });
  }
  const shaded = /^(light|pale|pastel|soft|dark|deep) ([a-z]+)$/u.exec(cleaned);
  const shade = shaded && shadeColour(shaded[1] === 'dark' || shaded[1] === 'deep' ? 'Dark' : shaded[1] === 'pastel' ? 'Pastel' : 'Light', shaded[2]!);
  return shade ? Object.freeze({ kind: 'solid', ...shade, isWhiteStudio: false }) : null;
}

/** A lighter or darker version of a named colour; null for the whites and black, which have none. */
function shadeColour(prefix: 'Light' | 'Pastel' | 'Dark', name: string): Pick<NamedBackgroundColour, 'rgb' | 'label'> | null {
  const base = Object.hasOwn(NAMED_BACKGROUND_COLOURS, name) ? NAMED_BACKGROUND_COLOURS[name]! : null;
  if (!base || base.whiteStudio || name === 'black') return null;
  const mix = prefix === 'Dark' ? 0.45 : 0.55, target = prefix === 'Dark' ? 0 : 255;
  const channel = (value: number): number => Math.round(value * (1 - mix) + target * mix);
  return { rgb: Object.freeze([channel(base.rgb[0]), channel(base.rgb[1]), channel(base.rgb[2])] as const), label: `${prefix} ${base.label.toLowerCase()}` };
}

/** Every plain colour word {@link resolveBackgroundColourName} accepts, without its shades or the transparent words. */
export function listBackgroundColourWords(): readonly string[] {
  return Object.keys(NAMED_BACKGROUND_COLOURS);
}

/** Colours whose light and dark versions may name a colour nobody asked for by name. */
const SHADED_HUES = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink', 'brown'];

/** Nearest plain-language name for a fill colour, so every surface names a replacement the same way. */
export function nearestBackgroundColourLabel(red: number, green: number, blue: number, transparent: boolean): string {
  if (transparent) return 'Transparent';
  let bestLabel = 'Coloured';
  let bestDist = Infinity;
  const consider = (entry: Pick<NamedBackgroundColour, 'rgb' | 'label'> | null): void => {
    if (!entry) return;
    const d = Math.hypot(entry.rgb[0] - red, entry.rgb[1] - green, entry.rgb[2] - blue);
    if (d < bestDist) {
      bestDist = d;
      bestLabel = entry.label;
    }
  };
  Object.values(NAMED_BACKGROUND_COLOURS).forEach(consider);
  if (bestDist > 0) {
    // A shade that can be asked for by name keeps that name: "light pink" is nearer to beige than to pink.
    for (const word of Object.keys(NAMED_BACKGROUND_COLOURS)) for (const prefix of ['Light', 'Dark'] as const) {
      const shade = shadeColour(prefix, word);
      if (shade && shade.rgb[0] === red && shade.rgb[1] === green && shade.rgb[2] === blue) return shade.label;
    }
  }
  if (bestDist <= 6) return bestLabel;
  const maxC = Math.max(red, green, blue);
  const minC = Math.min(red, green, blue);
  if (maxC - minC <= 10) {
    if (maxC >= 245) return 'White';
    if (maxC <= 15) return 'Black';
    if (maxC >= 195) return 'Light grey';
    if (maxC <= 85) return 'Dark grey';
    return 'Grey';
  }
  for (const word of SHADED_HUES) { consider(shadeColour('Light', word)); consider(shadeColour('Dark', word)); }
  return bestLabel;
}
