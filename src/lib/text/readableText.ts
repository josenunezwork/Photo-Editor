import { linearLuma709, linearToSrgb, rgbaToHex, srgbToLinear } from '@/lib/color/color';
import { createId, type LayerStyle, type TextContent } from '@/model/Layer';

/**
 * What makes text readable on any photo: a soft shadow round the letters, dark or light, with one strength. It is stored
 * as ordinary layer styles, so every reader of a saved photo draws it; `readable` in a style's params marks the ones that
 * belong to it and holds the strength, and travels with a copy or a save.
 */
export interface ReadableText {
  /** 0 to 100. */
  readonly strength: number;
  /** Optional photo-derived shade color (`#rrggbb`); omitted uses black or white opposite the letters. */
  readonly color?: string;
}

const MARK = 'readable';
/** How far the soft shade reaches, in letter sizes: a wide fading cloud, a closer cushion, and a tight anchor. */
const WIDE_REACH = 0.52, REACH = 0.26, TIGHT_REACH = 0.13;
/** Pre-3-layer saved files stored one outer-glow and one drop-shadow using this reach. */
const LEGACY_REACH = 0.24;
/** The share of each soft layer's opacity that lies right beside a letter, measured in linear light. */
const WIDE_BESIDE = 0.2, BESIDE = 0.28;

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
const validHex = (color: string | undefined): color is string => typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color);
const rounded = (value: number) => Math.round(value * 100) / 100;

type StyleSpec = Pick<LayerStyle, 'type' | 'params'>;

/** `scale` is how large the layer draws its own pixels: styles are measured on the photo. */
function readableSpecs(text: Lettering, { color, strength }: ReadableText, scale: number): StyleSpec[] {
  const em = text.fontSize * scale;
  const share = Math.min(100, Math.max(0, strength)) / 100;
  const shade = validHex(color) ? color : opposite(text.color);
  return [
    { type: 'outer-glow', params: { color: shade, opacity: rounded(0.95 * share), size: Math.max(4, Math.round(em * WIDE_REACH)), [MARK]: strength } },
    { type: 'outer-glow', params: { color: shade, opacity: rounded(0.98 * share), size: Math.max(2, Math.round(em * REACH)), [MARK]: strength } },
    { type: 'drop-shadow', params: { color: shade, opacity: rounded(share), distance: rounded(em * 0.03), angle: 90, size: Math.max(1, Math.round(em * TIGHT_REACH)), [MARK]: strength } },
  ];
}

/** The weakest strength that lays a veil this dense, 0 to 1, right beside the letters. */
export function readableStrengthFor(veil: number): number {
  if (veil <= 0) return 0;
  for (let strength = 5; strength < 100; strength += 5) {
    const share = strength / 100;
    const cover = 1 - (1 - 0.95 * share * WIDE_BESIDE) * (1 - 0.98 * share * BESIDE) * (1 - share * BESIDE);
    if (cover >= veil) return strength;
  }
  return 100;
}

/** A layer style that is part of the readable shadow. */
export const isReadableTextStyle = (style: LayerStyle) => typeof style.params[MARK] === 'number';

export function readableTextOf(styles: readonly LayerStyle[]): ReadableText | null {
  const style = styles.find((candidate) => candidate.enabled && isReadableTextStyle(candidate));
  if (!style) return null;
  const rawColor = typeof style.params.color === 'string' ? style.params.color.toLowerCase() : undefined;
  const color = validHex(rawColor) && rawColor !== '#000000' && rawColor !== '#ffffff' ? rawColor : undefined;
  return color ? { strength: Number(style.params[MARK]), color } : { strength: Number(style.params[MARK]) };
}

export function sameReadableText(left: ReadableText | null, right: ReadableText | null): boolean {
  return left?.strength === right?.strength && left?.color === right?.color;
}

export function stylesWithReadableText(styles: readonly LayerStyle[], text: Lettering, readable: ReadableText | null, scale = 1): LayerStyle[] {
  const others = styles.filter((style) => !isReadableTextStyle(style));
  const own = styles.filter(isReadableTextStyle);
  // Before the rest: styles above it on the list are drawn over it.
  return readable ? [...readableSpecs(text, readable, scale).map((spec, index) => ({
    id: own[index]?.type === spec.type ? own[index].id : createId('style'), enabled: true, ...spec,
  })), ...others] : others;
}

function legacyReadableSpecs(text: Lettering, { color, strength }: ReadableText, scale: number): StyleSpec[] {
  const em = text.fontSize * scale;
  const share = Math.min(100, Math.max(0, strength)) / 100;
  const shade = validHex(color) ? color : opposite(text.color);
  return [
    { type: 'outer-glow', params: { color: shade, opacity: rounded(0.9 * share), size: Math.max(2, Math.round(em * LEGACY_REACH)), [MARK]: strength } },
    { type: 'drop-shadow', params: { color: shade, opacity: rounded(share), distance: rounded(em * 0.02), angle: 90, size: Math.max(1, Math.round(em * LEGACY_REACH * 0.6)), [MARK]: strength } },
  ];
}

/** Keeps the shadow right for letters that got another size or color; one adjusted by hand stays as it was set. */
export function refitReadableText(styles: LayerStyle[], before: Lettering, after: Lettering, scale = 1): LayerStyle[] {
  const readable = readableTextOf(styles);
  if (!readable || (before.color === after.color && before.fontSize === after.fontSize)) return styles;
  const readableStyles = styles.filter(isReadableTextStyle);
  const isLegacy = readableStyles.length === 2
    && readableStyles[0]?.type === 'outer-glow' && readableStyles[1]?.type === 'drop-shadow';
  const specsOf = isLegacy ? legacyReadableSpecs : readableSpecs;
  const own = specsOf(before, readable, scale);
  const nextReadable = readable.color && colorContrast(after.color, readable.color) < 3 ? { strength: readable.strength } : readable;
  const next = specsOf(after, nextReadable, scale);
  let readableIndex = 0;
  return styles.map((style) => {
    if (!isReadableTextStyle(style)) return style;
    const at = readableIndex;
    readableIndex += 1;
    const spec = own[at];
    const untouched = Boolean(spec && spec.type === style.type && Object.entries(spec.params).every(([name, value]) => style.params[name] === value));
    return untouched && next[at] ? { ...style, params: next[at].params } : style;
  });
}

/** Photos are mixed in linear light and a page is not: there a dark shadow comes out twice as dense, and a light one thinner. */
const pageShadeFactor = (shade: string) => (luminance(shade) < 0.18 ? 0.5 : 1.2);

/** The same look as a CSS filter, for letters shown outside the renderer: while they are typed, and in small pictures. */
export function readableTextFilter(text: Lettering, readable: ReadableText | null, scale = 1): string | undefined {
  if (!readable) return undefined;
  return readableSpecs(text, readable, scale).map(({ params }) => {
    const shade = String(params.color);
    const ink = `color-mix(in srgb, ${shade} ${Math.min(100, Math.round(Number(params.opacity) * 100 * pageShadeFactor(shade))).toString()}%, transparent)`;
    return `drop-shadow(0 ${Number(params.distance ?? 0).toFixed(2)}px ${(Number(params.size) / 2).toFixed(2)}px ${ink})`;
  }).join(' ');
}

interface CalmRect { readonly x: number; readonly y: number; readonly w: number; readonly h: number }

/**
 * Picks the calmest corner, top, or lower-third spot for a newly added text layer when no explicit position was given,
 * plus a photo-tinted soft shade if the photo behind the chosen spot is still busy.
 */
export function calmSpotAndShadeForNewText(
  sample: { readonly width: number; readonly height: number; readonly data: Uint8Array },
  docWidth: number,
  docHeight: number,
  box: CalmRect,
  inkColor: string,
  avoid: readonly CalmRect[] = [],
): { readonly dx: number; readonly dy: number; readonly shade: ReadableText | null } | null {
  if (sample.width < 4 || sample.height < 4 || docWidth <= 0 || docHeight <= 0 || box.w <= 0 || box.h <= 0) return null;
  let opaque = 0;
  for (let i = 3; i < sample.data.length; i += 4) if (sample.data[i]! >= 128) opaque += 1;
  if (opaque * 2 < sample.width * sample.height) return null;

  const inkY = luminance(inkColor);
  const isDark = inkY <= 0.18;
  const short = Math.min(docWidth, docHeight);
  const margin = Math.round(short * 0.06);
  const roomW = Math.max(0, docWidth - margin * 2 - box.w);
  const roomH = Math.max(0, docHeight - margin * 2 - box.h);
  const sx = sample.width / docWidth;
  const sy = sample.height / docHeight;
  const overlapArea = (a: CalmRect, b: CalmRect) =>
    Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const candidates: readonly (readonly [number, number, number])[] = [
    [0.5, 0.85, 0], [0.5, 0.08, 0.02],
    [0, 0.85, 0.03], [1, 0.85, 0.03], [0, 0.08, 0.04], [1, 0.08, 0.04],
    [0, 0.5, 0.08], [1, 0.5, 0.08], [0.5, 0.5, 0.22],
  ];
  let best: { readonly score: number; readonly dx: number; readonly dy: number; readonly shade: ReadableText | null } | null = null;
  for (const [fx, fy, centerBias] of candidates) {
    const x = margin + roomW * fx;
    const y = margin + roomH * fy;
    const rect: CalmRect = { x, y, w: box.w, h: box.h };
    const x0 = Math.max(0, Math.min(sample.width - 2, Math.floor(rect.x * sx)));
    const y0 = Math.max(0, Math.min(sample.height - 2, Math.floor(rect.y * sy)));
    const x1 = Math.max(x0 + 1, Math.min(sample.width - 1, Math.ceil((rect.x + rect.w) * sx)));
    const y1 = Math.max(y0 + 1, Math.min(sample.height - 1, Math.ceil((rect.y + rect.h) * sy)));
    const lumas: number[] = [];
    let edge = 0, sumR = 0, sumG = 0, sumB = 0;
    for (let py = y0; py < y1; py += 1) {
      for (let px = x0; px < x1; px += 1) {
        const a = (py * sample.width + px) * 4;
        if (sample.data[a + 3]! < 128) continue;
        const lr = srgbToLinear(sample.data[a]! / 255);
        const lg = srgbToLinear(sample.data[a + 1]! / 255);
        const lb = srgbToLinear(sample.data[a + 2]! / 255);
        sumR += lr; sumG += lg; sumB += lb;
        lumas.push(linearLuma709(lr, lg, lb));
        const r = (py * sample.width + px + 1) * 4;
        const d = ((py + 1) * sample.width + px) * 4;
        edge += Math.abs(sample.data[a]! - sample.data[r]!) + Math.abs(sample.data[a + 1]! - sample.data[r + 1]!) + Math.abs(sample.data[a + 2]! - sample.data[r + 2]!)
          + Math.abs(sample.data[a]! - sample.data[d]!) + Math.abs(sample.data[a + 1]! - sample.data[d + 1]!) + Math.abs(sample.data[a + 2]! - sample.data[d + 2]!);
      }
    }
    if (lumas.length === 0) continue;
    lumas.sort((a, b) => a - b);
    const hardest = lumas[Math.min(lumas.length - 1, Math.floor(lumas.length * (isDark ? 0.05 : 0.95)))]!;
    const wanted = isDark ? Math.min(1, 4.5 * (inkY + 0.05) - 0.05) : Math.max(0, (inkY + 0.05) / 4.5 - 0.05);
    const veil = isDark
      ? (hardest >= wanted ? 0 : Math.min(1, (wanted - hardest) / Math.max(1e-4, 1 - hardest)))
      : (hardest <= wanted ? 0 : Math.min(1, 1 - wanted / Math.max(1e-4, hardest)));
    const busy = edge / (lumas.length * 6 * 255);
    const takenShare = avoid.reduce((sum, other) => sum + overlapArea(rect, other), 0) / Math.max(1, box.w * box.h);
    const score = busy * 2.4 + veil * 1.3 + centerBias + takenShare * 4;
    if (!best || score < best.score) {
      let shade: ReadableText | null = null;
      if (veil > 0.1) {
        const mr = sumR / lumas.length, mg = sumG / lumas.length, mb = sumB / lumas.length;
        const meanY = Math.max(1e-4, linearLuma709(mr, mg, mb));
        const targetY = isDark ? 0.9 : 0.015;
        const chroma = isDark ? 0.28 : 0.55;
        const mix = (ch: number) => Math.max(0, Math.min(1, targetY * (1 - chroma) + Math.min(1, ch * targetY / meanY) * chroma));
        const shadeColor = rgbaToHex({ r: linearToSrgb(mix(mr)), g: linearToSrgb(mix(mg)), b: linearToSrgb(mix(mb)), a: 1 }).slice(0, 7);
        shade = { strength: readableStrengthFor(veil), color: shadeColor };
      }
      best = { score, dx: Math.round(x - box.x), dy: Math.round(y - box.y), shade };
    }
  }
  return best ? { dx: best.dx, dy: best.dy, shade: best.shade } : null;
}
