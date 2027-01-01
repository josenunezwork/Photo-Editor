import type { LayerTextData, ParagraphStyle, TextStyle } from 'ag-psd';

/**
 * Original PSD text is classified before its metadata is reduced to native
 * TextContent. Unsupported active semantics retain only the supplied raster,
 * so an untouched save cannot turn a decorated or warped preview into plain
 * editable type. Known decoder defaults do not themselves imply a loss.
 */
export type PhotoshopTextImportLoss = 'text geometry' | 'character styling' | 'paragraph layout' | 'per-run leading';

const MAPPED_CHARACTER_FIELDS: ReadonlySet<string> = new Set([
  'font', 'fontSize', 'fauxBold', 'fauxItalic', 'fillColor', 'horizontalScale', 'tracking',
  'autoLeading', 'leading', 'strikethrough', 'underline',
  // These properties have no effect when their associated drawing flags are off.
  'strokeColor', 'fillFirst', 'yUnderline', 'outlineWidth',
]);

// These neutral values mirror ag-psd's defaultStyle; unknown defined keys fail closed.
const CHARACTER_DEFAULTS: Readonly<Record<string, unknown>> = {
  verticalScale: 1, autoKerning: true, kerning: 0, baselineShift: 0,
  fontBaseline: 0,
  ligatures: true, dLigatures: false, baselineDirection: 2, tsume: 0,
  styleRunAlignment: 2, language: 0, noBreak: false, fillFlag: true,
  strokeFlag: false, characterDirection: 0, hindiNumbers: false,
  kashida: 1, diacriticPos: 2,
};

const MAPPED_PARAGRAPH_FIELDS: ReadonlySet<string> = new Set([
  'justification',
  // A box is read as text only where its lines break as in its picture, whatever broke them.
  'autoHyphenate',
]);
// Paragraph defaults mirror ag-psd's defaultParagraphStyle.
const PARAGRAPH_DEFAULTS: Readonly<Record<string, unknown>> = {
  firstLineIndent: 0, startIndent: 0, endIndent: 0, spaceBefore: 0, spaceAfter: 0,
  hyphenatedWordSize: 6, preHyphen: 2, postHyphen: 2,
  consecutiveHyphens: 8, zone: 36, wordSpacing: [0.8, 1, 1.33],
  letterSpacing: [0, 0, 0], glyphSpacing: [1, 1, 1], autoLeading: 1.2,
  leadingType: 0, hanging: false, burasagari: false, kinsokuOrder: 0,
  everyLineComposer: false,
};

function equalsDefault(value: unknown, expected: unknown): boolean {
  return Array.isArray(expected)
    ? Array.isArray(value) && value.length === expected.length && value.every((item, index) => item === expected[index])
    : value === expected;
}

function hasUnmappedSemantics(
  value: TextStyle | ParagraphStyle,
  mapped: ReadonlySet<string>,
  defaults: Readonly<Record<string, unknown>>,
): boolean {
  const fields: [string, unknown][] = Object.entries(value);
  return fields.some(([key, entry]) => entry !== undefined && !mapped.has(key)
    && (!Object.prototype.hasOwnProperty.call(defaults, key) || !equalsDefault(entry, defaults[key])));
}

function hasUnsupportedGeometry(text: LayerTextData): boolean {
  const transform = text.transform;
  return Boolean(
    (text.orientation !== undefined && text.orientation !== 'horizontal')
    || (text.warp?.style !== undefined && text.warp.style !== 'none')
    || (transform && (transform.length !== 6 || !transform.every(Number.isFinite)
      || transform[0] !== 1 || transform[1] !== 0 || transform[2] !== 0 || transform[3] !== 1))
    || (text.shapeType === 'box' ? text.boxBounds?.length !== 4 || !text.boxBounds.every(Number.isFinite) || !transform : text.boxBounds)
    || text.textPath
    || text.pointBase?.some((value) => value !== 0)
    || (text.gridding !== undefined && text.gridding !== 'none')
    || text.gridInfo?.isOn || text.gridInfo?.alignLineHeightToGridFlags,
  );
}

export function photoshopTextImportLosses(text: LayerTextData): readonly PhotoshopTextImportLoss[] {
  const losses = new Set<PhotoshopTextImportLoss>();
  if (hasUnsupportedGeometry(text)) losses.add('text geometry');
  const styles = text.styleRuns?.length
    ? text.styleRuns.map((run) => ({ ...text.style, ...run.style }))
    : [text.style ?? {}];
  const paragraphs = text.paragraphStyleRuns?.length
    ? text.paragraphStyleRuns.map((run) => ({ ...text.paragraphStyle, ...run.style }))
    : [text.paragraphStyle ?? {}];

  for (const style of styles) {
    const color = style.fillColor;
    const lineHeight = style.leading && style.fontSize ? style.leading / style.fontSize : undefined;
    const { fontCaps, ...others } = style;
    if (hasUnmappedSemantics(others, MAPPED_CHARACTER_FIELDS, CHARACTER_DEFAULTS) || (fontCaps !== undefined && fontCaps !== 0 && fontCaps !== 2)
      || (lineHeight !== undefined && (!Number.isFinite(lineHeight) || lineHeight < 0.5 || lineHeight > 4))
      || (color && 'a' in color && color.a !== undefined && color.a !== 255)) {
      losses.add('character styling');
    }
  }
  const firstStyle = styles[0]!;
  // Lines stand a share of their largest letters apart here, so leading that grows with the size is kept.
  const share = ({ fontSize, leading }: TextStyle) => (leading && fontSize ? leading / fontSize : 0);
  if (styles.some((style) => ((style.leading ?? 0) !== (firstStyle.leading ?? 0) && Math.abs(share(style) - share(firstStyle)) > 1e-4)
    || (style.autoLeading ?? true) !== (firstStyle.autoLeading ?? true))) losses.add('per-run leading');

  const firstAlignment = paragraphs[0]!.justification ?? 'left';
  if (paragraphs.some((paragraph) => hasUnmappedSemantics(paragraph, MAPPED_PARAGRAPH_FIELDS, PARAGRAPH_DEFAULTS)
    || !['left', 'center', 'right', ...(text.shapeType === 'box' ? ['justify-left'] : [])].includes(paragraph.justification ?? 'left')
    || (paragraph.justification ?? 'left') !== firstAlignment)) losses.add('paragraph layout');
  return [...losses];
}
