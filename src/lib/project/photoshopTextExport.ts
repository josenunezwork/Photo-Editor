import type { LayerTextData } from 'ag-psd';

import { isTextBendActive, layerSourceSize, type Layer, type TextContent } from '@/model/Layer';

/**
 * The editable PSD subset keeps the raster preview and translates only plain
 * point text with known PostScript font faces. Unsupported text remains raster
 * rather than acquiring metadata that promises a different editable appearance.
 * Another application may substitute the font and lay the line out differently.
 */
const FONT_FACES = [
  { family: 'Arial', faces: ['ArialMT', 'Arial-BoldMT', 'Arial-ItalicMT', 'Arial-BoldItalicMT'] },
  { family: 'Helvetica', faces: ['Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique', 'Helvetica-BoldOblique'] },
  { family: 'Times New Roman', faces: ['TimesNewRomanPSMT', 'TimesNewRomanPS-BoldMT', 'TimesNewRomanPS-ItalicMT', 'TimesNewRomanPS-BoldItalicMT'] },
  { family: 'Courier New', faces: ['CourierNewPSMT', 'CourierNewPS-BoldMT', 'CourierNewPS-ItalicMT', 'CourierNewPS-BoldItalicMT'] },
] as const;

export function photoshopPointTextFontFamily(name: string): string {
  return FONT_FACES.find((font) => font.faces.some((face) => face === name))?.family ?? name;
}

type PointTextStyle = Pick<TextContent, 'content' | 'fontFamily' | 'fontSize' | 'italic' | 'align'>;

function pointTextFont(family: string) {
  const match = /^\s*(?:"([^"]+)"|'([^']+)'|([^,"']+?))\s*(?:,|$)/u.exec(family);
  const name = match?.[1] ?? match?.[2] ?? match?.[3];
  return FONT_FACES.find((candidate) => candidate.family.toLowerCase() === name?.toLowerCase());
}

function pointTextMetrics(text: PointTextStyle, weight: number) {
  if (typeof document === 'undefined' || text.align === 'justify') return null;
  const context = document.createElement('canvas').getContext('2d');
  if (!context) return null;
  context.font = `${text.italic ? 'italic' : 'normal'} ${weight.toString()} ${text.fontSize.toString()}px ${text.fontFamily}`;
  context.textAlign = text.align;
  context.textBaseline = 'top';
  const topAscent = context.measureText(text.content).actualBoundingBoxAscent;
  context.textBaseline = 'alphabetic';
  const metrics = context.measureText(text.content);
  const baselineOffset = metrics.actualBoundingBoxAscent - topAscent;
  return [baselineOffset, metrics.actualBoundingBoxLeft, metrics.actualBoundingBoxRight,
    metrics.actualBoundingBoxAscent, metrics.actualBoundingBoxDescent].every(Number.isFinite)
    ? { metrics, baselineOffset } : null;
}

/** Point-text transforms carry the anchor; TySh rectangle fields carry ink bounds. */
export function importPhotoshopPointTextAnchor(
  source: LayerTextData,
  text: PointTextStyle,
  weight: number,
): { x: number; y: number } | null {
  const transform = source.transform;
  const style = { ...source.style, ...source.styleRuns?.[0]?.style };
  const paragraph = { ...source.paragraphStyle, ...source.paragraphStyleRuns?.[0]?.style };
  if (source.shapeType !== 'point' || source.orientation === 'vertical'
    || (source.warp?.style && source.warp.style !== 'none')
    || (source.styleRuns?.length ?? 0) > 1 || (source.paragraphStyleRuns?.length ?? 0) > 1
    || source.pointBase?.some((value) => value !== 0)
    || paragraph.firstLineIndent || paragraph.startIndent || paragraph.endIndent
    || paragraph.spaceBefore || paragraph.spaceAfter
    || /[\r\n\u2028\u2029]/u.test(source.text)
    || (style.tracking ?? 0) !== 0 || style.baselineShift || style.underline || style.strikethrough
    || style.fontCaps || style.strokeFlag
    || (style.horizontalScale ?? 1) !== 1 || (style.verticalScale ?? 1) !== 1
    || !transform || transform.length !== 6 || !transform.every(Number.isFinite)
    || transform[0] !== 1 || transform[1] !== 0 || transform[2] !== 0 || transform[3] !== 1
    || !pointTextFont(text.fontFamily) || (weight !== 400 && weight !== 700)) return null;
  const measured = pointTextMetrics(text, weight);
  if (!measured) return null;
  const y = transform[5]! - measured.baselineOffset;
  return Number.isFinite(y) ? { x: transform[4]!, y } : null;
}

export function exportPhotoshopPointText(layer: Layer): LayerTextData | null {
  const text = layer.text;
  const source = layerSourceSize(layer);
  if (!text || layer.type !== 'raster' || layer.vector || layer.smartObject || layer.quad || layer.rotation !== 0
    || !Number.isInteger(layer.offset.x) || !Number.isInteger(layer.offset.y)
    || Math.abs(layer.offset.x) > 1_000_000 || Math.abs(layer.offset.y) > 1_000_000
    || layer.size.w !== source.w || layer.size.h !== source.h
    || layer.effects.some((effect) => effect.enabled)
    // Bent text has no point-text form there: it goes as its pixels, which look the same.
    || text.runs?.length || text.paragraphs?.length || isTextBendActive(text.bend)
    || text.boxWidth !== undefined || text.boxHeight !== undefined
    || (text.overflow !== undefined && text.overflow !== 'visible')
    || text.align === 'justify' || text.letterSpacing !== 0 || text.baselineShift || text.underline || text.strikethrough
    || (text.caps !== undefined && text.caps !== 'none')
    || text.spaceBefore || text.spaceAfter || text.firstLineIndent
    || (text.fontStretch !== undefined && text.fontStretch !== 100)
    || !text.content || /[\u0000-\u001f\u007f\u2028\u2029]/u.test(text.content)
    || !/^#[0-9a-f]{6}$/iu.test(text.color)
    || ![text.fontSize, text.lineHeight, text.letterSpacing, text.x, text.y, layer.offset.x, layer.offset.y].every(Number.isFinite)
    || text.fontSize < 1 || text.lineHeight <= 0) return null;

  const weight = text.fontWeight ?? (text.bold ? 700 : 400);
  if (weight !== 400 && weight !== 700) return null;
  const font = pointTextFont(text.fontFamily);
  if (!font) return null;
  const face = font.faces[(weight === 700 ? 1 : 0) + (text.italic ? 2 : 0)];
  const measured = pointTextMetrics(text, weight);
  if (!face || !measured) return null;
  const { metrics, baselineOffset } = measured;
  const anchorX = layer.offset.x + text.x;
  const baselineY = layer.offset.y + text.y + baselineOffset;
  const left = anchorX - metrics.actualBoundingBoxLeft;
  const top = baselineY - metrics.actualBoundingBoxAscent;
  const right = anchorX + metrics.actualBoundingBoxRight;
  const bottom = baselineY + metrics.actualBoundingBoxDescent;
  const leading = text.fontSize * text.lineHeight;
  if (![anchorX, baselineY, left, top, right, bottom, leading].every(Number.isFinite)
    || left > right || top > bottom) return null;
  const sourceRight = layer.offset.x + source.w;
  const sourceBottom = layer.offset.y + source.h;
  // Outward rounding plus one pixel reserves an antialias fringe; uncertain
  // edge-touching ink stays raster instead of revealing clipped glyphs on redraw.
  if (![sourceRight, sourceBottom].every(Number.isFinite)
    || Math.floor(left) - 1 < layer.offset.x || Math.floor(top) - 1 < layer.offset.y
    || Math.ceil(right) + 1 > sourceRight || Math.ceil(bottom) + 1 > sourceBottom) return null;
  const color = Number.parseInt(text.color.slice(1), 16);
  return {
    text: text.content,
    shapeType: 'point',
    orientation: 'horizontal',
    antiAlias: 'smooth',
    left,
    top,
    right,
    bottom,
    transform: [1, 0, 0, 1, anchorX, baselineY],
    paragraphStyle: { justification: text.align },
    style: {
      font: { name: face },
      fontSize: text.fontSize,
      autoLeading: false,
      leading,
      tracking: text.letterSpacing / text.fontSize * 1000,
      fillColor: { r: color >>> 16, g: color >>> 8 & 255, b: color & 255 },
    },
  };
}
