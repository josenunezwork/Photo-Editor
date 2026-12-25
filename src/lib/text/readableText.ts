import { linearLuma709, srgbToLinear } from '@/lib/color/color';
import { createId, type LayerStyle, type TextContent } from '@/model/Layer';

/**
 * What makes text readable on any photo: a soft shadow round the letters, or a ground under them, with one strength.
 * It is stored as ordinary layer styles, so every reader of a saved photo draws it; `readable` in a style's params
 * marks the ones that belong to it and holds the strength, and travels with a copy or a save.
 */
export interface ReadableText {
  readonly kind: 'shadow' | 'ground';
  /** 1 to 100. */
  readonly strength: number;
  /** A ground's own color; without one it is black or white, whichever the letters stand out from. */
  readonly color?: string;
}

export const READABLE_TEXT_STRENGTH = 60;
const MARK = 'readable';
/** In letter sizes: enough for the outlines of neighbors to close into one ground with a nearly straight edge. */
const GROUND_REACH = 0.48;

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
function readableSpecs(text: Lettering, { color, kind, strength }: ReadableText, scale: number): StyleSpec[] {
  const em = text.fontSize * scale;
  const share = Math.min(100, Math.max(1, strength)) / 100;
  if (kind === 'ground') {
    const ground = color && colorContrast(color, text.color) >= 3 ? color : opposite(text.color);
    return [{ type: 'stroke', params: { color: ground, opacity: rounded(0.4 + 0.6 * share), width: Math.max(2, Math.min(250, Math.round(em * GROUND_REACH))), placement: 'outside', [MARK]: strength } }];
  }
  const shade = opposite(text.color);
  // A light veil shows more than a dark one of the same strength.
  return [
    { type: 'outer-glow', params: { color: shade, opacity: rounded((0.15 + 0.85 * share) * (shade === '#ffffff' ? 0.75 : 1)), size: Math.max(2, Math.round(em * (0.4 + 0.25 * share))), [MARK]: strength } },
    { type: 'drop-shadow', params: { color: shade, opacity: rounded(0.3 + 0.7 * share), distance: rounded(em * 0.02), angle: 90, size: Math.max(1, Math.round(em * (0.1 + 0.12 * share))), [MARK]: strength } },
  ];
}

/** A layer style that is part of the readable shadow or ground. */
export const isReadableTextStyle = (style: LayerStyle) => typeof style.params[MARK] === 'number';

export function readableTextOf(styles: readonly LayerStyle[]): ReadableText | null {
  const style = styles.find((candidate) => candidate.enabled && isReadableTextStyle(candidate));
  if (!style) return null;
  const strength = Number(style.params[MARK]);
  return style.type === 'stroke' ? { kind: 'ground', strength, color: String(style.params.color) } : { kind: 'shadow', strength };
}

export function sameReadableText(left: ReadableText | null, right: ReadableText | null): boolean {
  return left?.kind === right?.kind && left?.strength === right?.strength && left?.color === right?.color;
}

export function stylesWithReadableText(styles: readonly LayerStyle[], text: Lettering, readable: ReadableText | null, scale = 1): LayerStyle[] {
  const others = styles.filter((style) => !isReadableTextStyle(style));
  const own = styles.filter(isReadableTextStyle);
  // Before the rest: styles above it on the list are drawn over it.
  return readable ? [...readableSpecs(text, readable, scale).map((spec) => ({ id: own.find((style) => style.type === spec.type)?.id ?? createId('style'), enabled: true, ...spec })), ...others] : others;
}

/** Keeps the shadow or ground right for letters that got another size or color; one adjusted by hand stays as it was set. */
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

/** The same look as a CSS filter, for letters shown outside the renderer: while they are typed, and in small pictures. */
export function readableTextFilter(text: Lettering, readable: ReadableText | null, scale = 1): string | undefined {
  if (!readable) return undefined;
  return readableSpecs(text, readable, scale).flatMap(({ params, type }) => {
    const ink = `color-mix(in srgb, ${String(params.color)} ${Math.round(Number(params.opacity) * 100).toString()}%, transparent)`;
    if (type !== 'stroke') return [`drop-shadow(0 ${Number(params.distance ?? 0).toFixed(2)}px ${(Number(params.size) / 2).toFixed(2)}px ${ink})`];
    // Each shadow also falls from the ones before it, so short steps first and longer ones after fill the ground without gaps.
    return [0.18, 0.32, 0.5].flatMap((share) => {
      const step = (Number(params.width) * share).toFixed(2);
      return [[step, '0'], ['-' + step, '0'], ['0', step], ['0', '-' + step]].map(([x, y]) => `drop-shadow(${x}px ${y}px 0 ${String(params.color)})`);
    });
  }).join(' ');
}
