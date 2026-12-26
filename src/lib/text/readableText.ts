import { linearLuma709, srgbToLinear } from '@/lib/color/color';
import { createId, type LayerStyle, type TextContent } from '@/model/Layer';

/**
 * What makes text readable on any photo: a soft shadow round the letters, dark or light, with one strength. It is stored
 * as ordinary layer styles, so every reader of a saved photo draws it; `readable` in a style's params marks the ones that
 * belong to it and holds the strength, and travels with a copy or a save.
 */
export interface ReadableText {
  /** 0 to 100. */
  readonly strength: number;
}

const MARK = 'readable';
/** How far the shadow reaches, in letter sizes: about a third of a capital's height. */
const REACH = 0.24;
/** The share of each shadow's opacity that lies right beside a letter, measured on drawn text. */
const BESIDE = 0.3;

type Lettering = Pick<TextContent, 'color' | 'fontSize'>;

function luminance(hex: string): number {
  const value = Number.parseInt(hex.slice(1), 16);
  if (!Number.isFinite(value)) return 0;
  return linearLuma709(srgbToLinear((value >> 16 & 255) / 255), srgbToLinear((value >> 8 & 255) / 255), srgbToLinear((value & 255) / 255));
}

/** WCAG contrast of two `#rrggbb` colors, 1 to 21. */
export function colorContrast(left: string, right: string): number {
  const [a, b] = [luminance(left), luminance(right)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const opposite = (color: string) => (colorContrast(color, '#000000') >= colorContrast(color, '#ffffff') ? '#000000' : '#ffffff');
const rounded = (value: number) => Math.round(value * 100) / 100;

type StyleSpec = Pick<LayerStyle, 'type' | 'params'>;

/** `scale` is how large the layer draws its own pixels: styles are measured on the photo. */
function readableSpecs(text: Lettering, { strength }: ReadableText, scale: number): StyleSpec[] {
  const em = text.fontSize * scale;
  const share = Math.min(100, Math.max(0, strength)) / 100;
  const shade = opposite(text.color);
  return [
    { type: 'outer-glow', params: { color: shade, opacity: rounded(0.9 * share), size: Math.max(2, Math.round(em * REACH)), [MARK]: strength } },
    { type: 'drop-shadow', params: { color: shade, opacity: rounded(share), distance: rounded(em * 0.02), angle: 90, size: Math.max(1, Math.round(em * REACH * 0.6)), [MARK]: strength } },
  ];
}

/** The weakest strength that lays a veil this dense, 0 to 1, right beside the letters. */
export function readableStrengthFor(veil: number): number {
  if (veil <= 0) return 0;
  for (let strength = 5; strength < 100; strength += 5) {
    const share = strength / 100;
    if (1 - (1 - 0.9 * share * BESIDE) * (1 - share * BESIDE) >= veil) return strength;
  }
  return 100;
}

/** A layer style that is part of the readable shadow. */
export const isReadableTextStyle = (style: LayerStyle) => typeof style.params[MARK] === 'number';

export function readableTextOf(styles: readonly LayerStyle[]): ReadableText | null {
  const style = styles.find((candidate) => candidate.enabled && isReadableTextStyle(candidate));
  if (!style) return null;
  return { strength: Number(style.params[MARK]) };
}

export function sameReadableText(left: ReadableText | null, right: ReadableText | null): boolean {
  return left?.strength === right?.strength;
}

export function stylesWithReadableText(styles: readonly LayerStyle[], text: Lettering, readable: ReadableText | null, scale = 1): LayerStyle[] {
  const others = styles.filter((style) => !isReadableTextStyle(style));
  const own = styles.filter(isReadableTextStyle);
  // Before the rest: styles above it on the list are drawn over it.
  return readable ? [...readableSpecs(text, readable, scale).map((spec) => ({ id: own.find((style) => style.type === spec.type)?.id ?? createId('style'), enabled: true, ...spec })), ...others] : others;
}

/** Keeps the shadow right for letters that got another size or color; one adjusted by hand stays as it was set. */
export function refitReadableText(styles: LayerStyle[], before: Lettering, after: Lettering, scale = 1): LayerStyle[] {
  const readable = readableTextOf(styles);
  if (!readable || (before.color === after.color && before.fontSize === after.fontSize)) return styles;
  const own = readableSpecs(before, readable, scale);
  const next = readableSpecs(after, readable, scale);
  return styles.map((style) => {
    const at = isReadableTextStyle(style) ? own.findIndex((spec) => spec.type === style.type) : -1;
    const untouched = at >= 0 && Object.entries(own[at]!.params).every(([name, value]) => style.params[name] === value);
    return untouched ? { ...style, params: next[at]!.params } : style;
  });
}

/** Photos are mixed in linear light and a page is not: there a black shadow comes out twice as dense, and a white one thinner. */
const ON_A_PAGE: Readonly<Record<string, number>> = { '#000000': 0.5, '#ffffff': 1.2 };

/** The same look as a CSS filter, for letters shown outside the renderer: while they are typed, and in small pictures. */
export function readableTextFilter(text: Lettering, readable: ReadableText | null, scale = 1): string | undefined {
  if (!readable) return undefined;
  return readableSpecs(text, readable, scale).map(({ params }) => {
    const shade = String(params.color);
    const ink = `color-mix(in srgb, ${shade} ${Math.min(100, Math.round(Number(params.opacity) * 100 * ON_A_PAGE[shade]!)).toString()}%, transparent)`;
    return `drop-shadow(0 ${Number(params.distance ?? 0).toFixed(2)}px ${(Number(params.size) / 2).toFixed(2)}px ${ink})`;
  }).join(' ');
}
