import type { LayerTextData, TextStyle } from 'ag-psd';

import { isTextBendActive, layerSourceSize, resolveRunStyle, type Layer, type ResolvedRunStyle, type TextContent } from '@/model/Layer';
import type { ReadbackPixels } from '@/engine/CompositorReadback';
import { textFontsAreThere } from '@/lib/text/fontPresence';
import { measureTextInkBounds, paragraphRunsRightToLeft } from '@/lib/text/text';
import { firstBaselineBelowOrigin } from '@/lib/text/textLinePlace';

import { losesMaskSettings } from './photoshopMaskExport';
import { firstFontFamily, photoshopFontFor } from './photoshopFontNames';
import { photoshopTextBox } from './photoshopTextBox';

/**
 * Words stay words in a PSD, with their picture beside them, wherever the reader in `photoshopTextImportFidelity`
 * gives the same text back. What it would not give back goes as its picture alone, and `why` says for what reason:
 * text data must never promise another look than the pixels have.
 */
export type PhotoshopPointText = { readonly text: LayerTextData } | { readonly why: string };

const asPicture = (what: string): { readonly why: string } => ({ why: `${what} becomes a picture and can no longer be edited.` });

/** A letter of ink this far past the edge of its layer was cut off there, and would show again when redrawn. */
const CUT_OFF = 1.5;

function whyNotStyled({ baselineShift, caps, color, fontSize, fontStretch }: ResolvedRunStyle): string | null {
  if (caps === 'small') return 'Text in small capitals';
  if (baselineShift) return 'Raised or lowered text';
  if (fontStretch !== 100) return 'Text in a wider or narrower cut';
  if (!/^#[0-9a-f]{6}$/iu.test(color)) return 'Text in a see-through color';
  return fontSize >= 1 ? null : 'Text smaller than one pixel';
}

function whyNotSet(text: TextContent): string | null {
  if (isTextBendActive(text.bend)) return 'Text on a curve';
  if (!text.boxWidth && text.boxHeight !== undefined) return 'Text in a box without a width';
  // Only a box has two edges to set lines to, and Photoshop sets the last line of right-to-left words to the other one.
  if ((text.align === 'justify' && (!text.boxWidth || text.content.split('\n').some(paragraphRunsRightToLeft))) || text.paragraphs?.length || text.spaceBefore || text.spaceAfter || text.firstLineIndent) return 'Text with paragraph settings';
  if (!text.content.trim()) return 'Text without words';
  if (/[\u0000-\u0009\u000b-\u001f\u007f\u2028\u2029]/u.test(text.content)) return 'Text with tabs or control characters';
  return text.lineHeight >= 0.5 && text.lineHeight <= 4 ? null : 'Text with very close or very wide lines';
}

function whyNotPlaced(layer: Layer): string | null {
  const source = layerSourceSize(layer);
  if (layer.vector || layer.smartObject) return 'Text in a shape or Smart Object';
  if (layer.quad || layer.rotation !== 0 || layer.size.w !== source.w || layer.size.h !== source.h) return 'Text that is turned, scaled or in perspective';
  // Photoshop has the mask but not these, and the words would show a hard edge where there is a soft one.
  if (layer.hasMask && losesMaskSettings(layer)) return 'Text whose mask is feathered, inverted or moved';
  return layer.effects.some(({ enabled }) => enabled) ? 'Text with adjustments on its layer' : null;
}

/** Every letter with the style it resolves to, side by side; neighbors of one style together. */
function spansOf(text: TextContent): { readonly length: number; readonly style: ResolvedRunStyle }[] {
  const spans: { length: number; readonly style: ResolvedRunStyle }[] = [];
  const add = (length: number, style: ResolvedRunStyle) => {
    const last = spans.at(-1);
    if (length <= 0) return;
    if (last && JSON.stringify(last.style) === JSON.stringify(style)) last.length += length; else spans.push({ length, style });
  };
  let at = 0;
  for (const { end, start, style } of text.runs ?? []) {
    add(start - at, resolveRunStyle(text, undefined));
    add(end - start, resolveRunStyle(text, style));
    at = end;
  }
  add(text.content.length - at, resolveRunStyle(text, undefined));
  return spans;
}

function styleInFile({ caps, color, fontFamily, fontSize: asked, fontWeight, italic, letterSpacing, strikethrough, underline }: ResolvedRunStyle, lineHeight: number, scale: number): TextStyle | null {
  const face = photoshopFontFor(fontFamily, fontWeight, italic);
  if (!face) return null;
  const value = Number.parseInt(color.slice(1), 16), fontSize = asked * scale;
  return {
    font: { name: face.name },
    fontSize,
    // A browser thickens or slants a font that has no such cut, and so does Photoshop.
    ...(fontWeight >= 600 && face.weight < 600 ? { fauxBold: true } : {}),
    ...(italic && !face.italic ? { fauxItalic: true } : {}),
    ...(caps === 'all' ? { fontCaps: 2 } : {}),
    ...(strikethrough ? { strikethrough: true } : {}),
    ...(underline ? { underline: true } : {}),
    autoLeading: false,
    leading: fontSize * lineHeight,
    // Photoshop counts in whole thousandths of the size.
    tracking: Math.round(letterSpacing / fontSize * 1000),
    fillColor: { r: value >>> 16, g: value >>> 8 & 255, b: value & 255 },
  };
}

/** A layer cut to its ink, as layers of a PSD are: paint stands at all four edges. */
function isCutToItsInk({ data, height, width }: ReadbackPixels): boolean {
  const isPainted = (x: number, y: number) => data[(y * width + x) * 4 + 3]! > 0;
  const row = (y: number) => Array.from({ length: width }, (_, x) => x).some((x) => isPainted(x, y));
  const column = (x: number) => Array.from({ length: height }, (_, y) => y).some((y) => isPainted(x, y));
  return width > 0 && height > 0 && row(0) && row(height - 1) && column(0) && column(width - 1);
}

/** `pixels`: the stored picture of the layer. Without it, ink at the edge counts as cut off when in doubt. */
export function exportPhotoshopPointText(layer: Layer, pixels?: ReadbackPixels): PhotoshopPointText {
  const { text } = layer;
  if (!text || layer.type !== 'raster') return asPicture('This layer');
  const spans = spansOf(text);
  const why = whyNotPlaced(layer) ?? whyNotSet(text) ?? spans.map(({ style }) => whyNotStyled(style)).find((one) => one !== null);
  if (why) return asPicture(why);
  const box = text.boxWidth ? photoshopTextBox(text) : undefined;
  if (box === null) return asPicture('Text that cannot be measured');
  if (box === 'cut') return asPicture('Text that is cut off by its box');
  const runs: { length: number; style: TextStyle }[] = [];
  for (const { length, style } of spans) {
    const inFile = styleInFile(style, text.lineHeight, box?.scale ?? 1);
    if (!inFile) return { why: `Text in ${firstFontFamily(style.fontFamily) || 'this font'} becomes a picture and can no longer be edited, because the name that Photoshop has for this font is not known.` };
    runs.push({ length, style: inFile });
  }
  const below = firstBaselineBelowOrigin(text), ink = measureTextInkBounds(text, 0), source = layerSourceSize(layer);
  if (below === null || !ink || ![text.x, text.y, layer.offset.x, layer.offset.y].every((value) => Math.abs(value) <= 1_000_000)) return asPicture('Text that cannot be measured');
  const isPastTheEdge = Math.min(ink.left, ink.top, source.w - ink.right, source.h - ink.bottom) < -CUT_OFF;
  // In another font than the one that drew them the letters cannot be told to be cut off.
  if (isPastTheEdge && textFontsAreThere(text) && !(pixels && isCutToItsInk(pixels))) return asPicture('Text that is cut off at the edge of its layer');
  // The picture goes to whole pixels, and the words go with it.
  const x = Math.round(layer.offset.x), y = Math.round(layer.offset.y);
  return { text: {
    text: text.content,
    ...(box ? { shapeType: 'box', boxBounds: [...box.boxBounds] } : { shapeType: 'point' }),
    orientation: 'horizontal',
    antiAlias: 'smooth',
    left: x + ink.left,
    top: y + ink.top,
    right: x + ink.right,
    bottom: y + ink.bottom,
    transform: [1, 0, 0, 1, x + text.x, y + text.y + (box?.top ?? below)],
    paragraphStyle: { justification: text.align === 'justify' ? 'justify-left' : text.align, ...(box ? { autoHyphenate: false } : {}) },
    style: runs[0]!.style,
    ...(runs.length > 1 ? { styleRuns: runs } : {}),
  } };
}
