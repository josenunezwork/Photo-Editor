import { APP_SLUG } from '@/lib/brand';
import {
  paragraphStyleAt,
  parseTextAlign,
  resolveParagraphStyle,
  resolveRunStyle,
  sanitizeCssColor,
  sanitizeCssFontFamily,
  textCarriesParagraphTypography,
  type ResolvedRunStyle,
  type TextContent,
} from '@/model/Layer';
import { paragraphRunsRightToLeft, resolveTextEditingLayout, type TextEditingLayout, type TextFragment } from './text';

const DEFAULT_CSS_COLOR = '#ffffff';
const DEFAULT_CSS_FONT_FAMILY = 'Inter, system-ui, sans-serif';

/** `text-decoration-line` for a resolved style, or `none`. */
function decorationValue(style: Pick<ResolvedRunStyle, 'strikethrough' | 'underline'>): string {
  const parts = [style.underline ? 'underline' : '', style.strikethrough ? 'line-through' : ''].filter(Boolean);
  return parts.length > 0 ? parts.join(' ') : 'none';
}

export type TextLayerClipboardFormat = 'css' | 'html' | 'html-css' | 'svg' | 'text';

export interface TextLayerClipboardPayload {
  errorMessage: string;
  successMessage: string;
  text: string;
}

function cssNumber(value: number, digits = 2): string {
  if (!Number.isFinite(value)) {
    return '0';
  }

  return Number(value.toFixed(digits)).toString();
}

/**
 * Handoff uses the same measurable layout contract as raster text when DOM canvas is present.
 *
 * The non-DOM fallback is per-run too: it tracks the style the layout engine is
 * currently measuring under, so a mixed-size layer no longer estimates every
 * fragment at the layer default.
 */
function handoffTextLayout(text: TextContent): TextEditingLayout {
  let current = resolveRunStyle(text, undefined);
  const measureText = (value: string) => ({ width: value.length * current.fontSize * 0.6 } as TextMetrics);
  const estimate = (style: ResolvedRunStyle) => { current = style; };
  if (typeof globalThis.document === 'undefined') return resolveTextEditingLayout(text, { measureText }, estimate);
  const context = globalThis.document.createElement('canvas').getContext('2d');
  if (!context) return resolveTextEditingLayout(text, { measureText }, estimate);
  const applyStyle = (style: ResolvedRunStyle) => { current = style; context.font = (style.italic ? 'italic ' : '') + Math.round(style.fontWeight).toString() + ' ' + style.fontSize.toString() + 'px ' + style.fontFamily; };
  return resolveTextEditingLayout(text, context, applyStyle);
}

type HandoffLine = { readonly source: string; readonly line?: TextEditingLayout['editingLines'][number] };

/**
 * The lines a handoff emits.
 *
 * A run-free layer takes `TextLayout.lines` — the source wrapper's output, which
 * is exactly what the pre-CS3a handoff emitted — so its HTML and SVG stay
 * byte-identical to the build before CS3a. The two wrappers do not always agree
 * (see `BreakMode` in `text.ts`), so this is a real choice and not a shortcut.
 * Only a layer that genuinely carries runs switches to the painted lines,
 * because only those carry fragments to style.
 */
function handoffLines(text: TextContent, layout: TextEditingLayout): HandoffLine[] {
  // Paragraph typography and right-to-left paragraphs join runs as reasons to
  // take the painted lines: the source wrapper's plain strings carry neither
  // paragraph ordinal nor direction. Pure LTR text without runs/paragraph
  // typography stays on `layout.lines` so its output is byte-identical.
  if ((!text.runs || text.runs.length === 0) && !textCarriesParagraphTypography(text) && !layout.editingLines.some((line) => line.rightToLeft)) {
    return layout.lines.slice(0, layout.maxLines).map((source) => ({ source }));
  }

  return layout.editingLines.slice(0, layout.maxLines).map((line) => ({ source: text.content.slice(line.start, line.end), line }));
}

/**
 * Per-paragraph CSS for one `<p>`, relative to the layer rule.
 *
 * Emitted only where a paragraph genuinely overrides a layer default, so a
 * document with uniform paragraphs produces bare `<p>` elements rather than
 * seven redundant declarations each.
 */
function paragraphStyleDeclarations(text: TextContent, ordinal: number): string {
  const base = resolveParagraphStyle(text, undefined);
  const style = resolveParagraphStyle(text, paragraphStyleAt(text, ordinal));
  const declarations: string[] = [];

  const baseAlign = parseTextAlign(base.align) ?? 'left';
  const styleAlign = parseTextAlign(style.align) ?? 'left';
  const paragraphs = text.content.split('\n');
  const baseRtl = paragraphRunsRightToLeft(paragraphs[0] ?? '');
  const styleRtl = paragraphRunsRightToLeft(paragraphs[ordinal] ?? '');

  if (styleAlign !== baseAlign) declarations.push('text-align: ' + styleAlign + ';');
  if (styleRtl !== baseRtl) declarations.push('direction: ' + (styleRtl ? 'rtl' : 'ltr') + ';');
  if (style.spaceBefore !== 0) declarations.push('margin-top: ' + cssNumber(style.spaceBefore) + 'px;');
  if (style.spaceAfter !== 0) declarations.push('margin-bottom: ' + cssNumber(style.spaceAfter) + 'px;');
  if (style.firstLineIndent !== 0) declarations.push('text-indent: ' + cssNumber(style.firstLineIndent) + 'px;');

  return declarations.join(' ');
}

/**
 * Per-run overrides for a fragment, relative to the layer default that the base
 * CSS rule and the `<text>` attributes already carry. Emitted only where a line
 * is genuinely mixed, so a single-style layer's handoff is byte-identical to the
 * pre-CS3a output.
 */
function fragmentStyleOverrides(text: TextContent, fragment: TextFragment): Array<[string, string]> {
  const base = resolveRunStyle(text, undefined);
  const style = fragment.style;
  const overrides: Array<[string, string]> = [];
  const baseFontFamily = sanitizeCssFontFamily(base.fontFamily) ?? DEFAULT_CSS_FONT_FAMILY;
  const runFontFamily = sanitizeCssFontFamily(style.fontFamily) ?? DEFAULT_CSS_FONT_FAMILY;
  const baseColor = sanitizeCssColor(base.color) ?? DEFAULT_CSS_COLOR;
  const runColor = sanitizeCssColor(style.color) ?? DEFAULT_CSS_COLOR;
  if (runFontFamily !== baseFontFamily) overrides.push(['font-family', runFontFamily]);
  if (style.fontSize !== base.fontSize) overrides.push(['font-size', cssNumber(style.fontSize) + 'px']);
  if (runColor !== baseColor) overrides.push(['fill', runColor]);
  if (style.fontWeight !== base.fontWeight) overrides.push(['font-weight', Math.round(style.fontWeight).toString()]);
  if (style.fontStretch !== base.fontStretch) overrides.push(['font-stretch', cssNumber(style.fontStretch) + '%']);
  if (style.italic !== base.italic) overrides.push(['font-style', style.italic ? 'italic' : 'normal']);
  if (style.letterSpacing !== base.letterSpacing) overrides.push(['letter-spacing', cssNumber(style.letterSpacing) + 'px']);
  // `baseline-shift` is the SVG spelling and `vertical-align` the CSS one; the
  // emitters below rename it, exactly as they rename `fill` to `color`. Positive
  // raises in both, matching the model.
  if (style.baselineShift !== base.baselineShift) overrides.push(['baseline-shift', cssNumber(style.baselineShift) + 'px']);
  if (style.underline !== base.underline || style.strikethrough !== base.strikethrough) {
    overrides.push(['text-decoration', decorationValue(style)]);
  }
  if (style.caps !== base.caps) {
    overrides.push(['text-transform', style.caps === 'all' ? 'uppercase' : 'none']);
    overrides.push(['font-variant-caps', style.caps === 'small' ? 'small-caps' : 'normal']);
  }
  return overrides;
}

export function textLayerCssSelector(layerName: string): string {
  const slug = layerName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  // A class selector may not start with a digit; `.2024-sale` would match nothing.
  if (/^[0-9]/.test(slug)) return `.${APP_SLUG}-text-${slug}`;
  return '.' + (slug || `${APP_SLUG}-text`);
}

export function textLayerCssClassName(layerName: string): string {
  return textLayerCssSelector(layerName).slice(1);
}

export function textLayerHandoffDetail(format: TextLayerClipboardFormat, layerName: string): string {
  return format === 'text' ? 'literal content' : textLayerCssSelector(layerName);
}

function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtmlAttribute(value: string): string {
  return escapeHtmlText(value).replace(/"/g, '&quot;');
}

/**
 * Fragment bodies carry the author's SOURCE characters, not the painted string.
 *
 * `TextFragment.text` is already case-transformed under `caps: 'all'`, and the
 * handoff emits `text-transform` alongside it — writing the painted string as
 * well would hand the reader text that cannot be edited back to the original,
 * and would be flatly wrong for a fragment that turns caps back OFF against an
 * all-caps layer. For every pre-DT6a document the two strings are identical.
 */
function fragmentSource(text: TextContent, fragment: TextFragment): string {
  return text.content.slice(fragment.start, fragment.end);
}

export function textLayerHtml(text: TextContent, layerName: string): string {
  const layout = handoffTextLayout(text);
  const lines = handoffLines(text, layout);
  const renderLine = ({ source, line }: HandoffLine): string => (!line || line.uniform
    ? escapeHtmlText(source)
    : line.fragments.map((fragment) => {
      const overrides = fragmentStyleOverrides(text, fragment)
        .map(([property, value]) => (property === 'fill' ? 'color' : property === 'baseline-shift' ? 'vertical-align' : property) + ': ' + value + ';')
        .join(' ');
      return overrides ? '<span style="' + escapeHtmlAttribute(overrides) + '">' + escapeHtmlText(fragmentSource(text, fragment)) + '</span>' : escapeHtmlText(fragmentSource(text, fragment));
    }).join('') + escapeHtmlText(text.content.slice(line.paintEnd, line.end)));

  const firstRightToLeft = layout.editingLines[0]?.rightToLeft ?? false;
  const hasMixedDirections = layout.editingLines.slice(0, layout.maxLines)
    .some((line) => line.text.length > 0 && line.rightToLeft !== firstRightToLeft);

  if (!textCarriesParagraphTypography(text) && !hasMixedDirections) {
    return '<div class="' + textLayerCssClassName(layerName) + '">' + lines.map(renderLine).join('\n') + '</div>';
  }

  // One `<p>` per paragraph: `text-align`, margins and `text-indent` do not
  // apply to an inline span, so a paragraph's own typography has nowhere to
  // live in a flat `<div>` of lines.
  const groups: Array<{ ordinal: number; lines: HandoffLine[] }> = [];

  for (const entry of lines) {
    const ordinal = entry.line?.paragraph ?? 0;
    const last = groups[groups.length - 1];

    if (last && last.ordinal === ordinal) {
      last.lines.push(entry);
    } else {
      groups.push({ ordinal, lines: [entry] });
    }
  }

  const body = groups.map(({ ordinal, lines: group }) => {
    const declarations = paragraphStyleDeclarations(text, ordinal);
    return '<p' + (declarations ? ' style="' + escapeHtmlAttribute(declarations) + '"' : '') + '>' + group.map(renderLine).join('\n') + '</p>';
  }).join('\n');

  return '<div class="' + textLayerCssClassName(layerName) + '">' + body + '</div>';
}

export function textLayerHtmlCss(text: TextContent, layerName: string): string {
  return [
    '<style>',
    textLayerCss(text, textLayerCssSelector(layerName)),
    '</style>',
    '',
    textLayerHtml(text, layerName),
  ].join('\n');
}

export function textLayerPlainText(text: TextContent): string {
  return text.content;
}

/**
 * Formats per-run overrides as SVG `<tspan>` attributes.
 *
 * `text-transform` is CSS-only (not an SVG presentation attribute), so it rides
 * in `style=""`; `font-variant-caps` maps to SVG's `font-variant` presentation
 * attribute, matching `<text>`. Every other override from `fragmentStyleOverrides`
 * is already an SVG presentation attribute.
 */
function svgFragmentAttributes(overrides: Array<[string, string]>): string {
  const attributes: string[] = [];
  const styles: string[] = [];

  for (const [property, value] of overrides) {
    if (property === 'text-transform') {
      styles.push('text-transform: ' + value);
    } else if (property === 'font-variant-caps') {
      attributes.push(' font-variant="' + escapeHtmlAttribute(value) + '"');
    } else {
      attributes.push(' ' + property + '="' + escapeHtmlAttribute(value) + '"');
    }
  }

  if (styles.length > 0) {
    attributes.push(' style="' + escapeHtmlAttribute(styles.join('; ')) + '"');
  }

  return attributes.join('');
}

function svgTextAnchor(align: TextContent['align'], rightToLeft = false): 'start' | 'middle' | 'end' {
  if (align === 'center') return 'middle';
  if (rightToLeft) return align === 'left' ? 'end' : 'start';
  return align === 'right' ? 'end' : 'start';
}

export function textLayerSvg(text: TextContent, layerName: string, width: number, height: number): string {
  const className = textLayerCssClassName(layerName);
  // SVG 1.1 has no justification: there is no `text-anchor` value that spreads
  // word space, and no renderer obligation to. A justified paragraph is
  // therefore emitted anchored to its reading-start edge (`start`) — honestly
  // flat — rather than labelled with a value that would silently do nothing.
  const layout = handoffTextLayout(text);
  const firstRightToLeft = layout.editingLines[0]?.rightToLeft ?? false;
  const hasRtl = layout.editingLines.some((line) => line.rightToLeft);
  const textAnchor = svgTextAnchor(text.align, firstRightToLeft);
  const textAnchorX = firstRightToLeft && text.align === 'justify' && layout.editingLines[0]
    ? layout.editingLines[0].anchorX
    : layout.anchorX;
  const paragraphed = textCarriesParagraphTypography(text);
  // A uniform line keeps its single flat tspan; only a mixed line nests
  // per-fragment tspans, which inherit everything they do not override.
  const handoff = handoffLines(text, layout);
  let previousTop = 0;
  const tspans = handoff.flatMap(({ source, line }, index) => {
    const lineRightToLeft = line?.rightToLeft ?? firstRightToLeft;
    const lineAlign = paragraphed && line ? line.align : text.align;
    const anchor = (paragraphed || (lineRightToLeft && lineAlign === 'justify')) && line ? line.anchorX : layout.anchorX;
    const lineAnchor = svgTextAnchor(lineAlign, lineRightToLeft);
    // Drop the trailing wrap separator on RTL lines: under `xml:space="preserve"`
    // and `direction="rtl"`, that space sits at the left edge and shifts left/center lines right.
    const uniformContent = line?.rightToLeft ? text.content.slice(line.start, line.paintEnd) : source;
    // Under `hasRtl` without inter-tspan whitespace, an empty `<tspan>` ignores its
    // `dy` and collapses blank lines; omit it and accumulate `dy` into the next line.
    if (hasRtl && (!line || line.uniform) && uniformContent === '') return [];
    // With paragraph spacing the stack no longer advances by a constant, so the
    // vertical step is read off the measured layout instead of assumed — and
    // the x anchor comes from the line, which is where a first-line indent is.
    // Runs alone also break the constant: a line holding a larger run is taller,
    // so any painted line after the first steps by its measured top too.
    const step = line && (paragraphed || index > 0 || (hasRtl && line.top > 0))
      ? cssNumber(line.top - (index === 0 ? 0 : previousTop)) + 'px'
      : index === 0 ? '0' : cssNumber(layout.lineHeight) + 'px';
    if (line) previousTop = line.top;
    // An inline `<tspan>` whose direction differs from `<text>` needs
    // `unicode-bidi="isolate"` so SVG/Blink starts a new bidi direction for it.
    const directionAttribute = lineRightToLeft !== firstRightToLeft
      ? ' direction="' + (lineRightToLeft ? 'rtl' : 'ltr') + '" unicode-bidi="isolate"'
      : '';
    const anchorAttribute = lineAnchor !== textAnchor ? ' text-anchor="' + lineAnchor + '"' : '';
    const open = (hasRtl ? '' : '    ') + '<tspan x="' + cssNumber(anchor) + '" dy="' + step + '"' + directionAttribute + anchorAttribute + '>';
    if (!line || line.uniform) return [open + escapeHtmlText(uniformContent) + '</tspan>'];
    const body = line.fragments.map((fragment) => {
      const overrides = svgFragmentAttributes(fragmentStyleOverrides(text, fragment));
      return overrides ? '<tspan' + overrides + '>' + escapeHtmlText(fragmentSource(text, fragment)) + '</tspan>' : escapeHtmlText(fragmentSource(text, fragment));
    }).join('');
    const tail = line.rightToLeft ? '' : text.content.slice(line.paintEnd, line.end);
    return [open + body + escapeHtmlText(tail) + '</tspan>'];
  });
  const fontWeight = typeof text.fontWeight === 'number' ? Math.round(text.fontWeight).toString() : text.bold ? '700' : '400';
  const fontStretch = typeof text.fontStretch === 'number' ? cssNumber(text.fontStretch) + '%' : '100%';
  const characterDefaults = resolveRunStyle(text, undefined);
  // DT6a layer defaults, emitted only when stated so pre-DT6a layers stay
  // byte-identical. `text-transform` is CSS-only in SVG (not a presentation
  // attribute), while `text-decoration` and `font-variant` are SVG attributes.
  const textDecoration = characterDefaults.underline || characterDefaults.strikethrough
    ? ' text-decoration="' + decorationValue(characterDefaults) + '"'
    : '';
  const capsAttribute = characterDefaults.caps === 'all'
    ? ' style="text-transform: uppercase"'
    : characterDefaults.caps === 'small'
      ? ' font-variant="small-caps"'
      : '';
  const textOpen = '  <text class="' + escapeHtmlAttribute(className) + '" x="' + cssNumber(textAnchorX) + '" y="' + cssNumber(layout.anchorY) + '" dominant-baseline="text-before-edge"' + (layout.clipped ? ' clip-path="url(#' + escapeHtmlAttribute(className) + '-clip)"' : '') + ' fill="' + escapeHtmlAttribute(sanitizeCssColor(text.color) ?? DEFAULT_CSS_COLOR) + '" font-family="' + escapeHtmlAttribute(text.fontFamily) + '" font-size="' + cssNumber(layout.effectiveFontSize) + '" font-weight="' + fontWeight + '" font-stretch="' + fontStretch + '" font-style="' + (text.italic ? 'italic' : 'normal') + '" letter-spacing="' + cssNumber(text.letterSpacing) + '"' + textDecoration + capsAttribute + (firstRightToLeft ? ' direction="rtl"' : '') + ' text-anchor="' + textAnchor + '" xml:space="preserve">';

  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="' + cssNumber(width) + '" height="' + cssNumber(height) + '" viewBox="0 0 ' + cssNumber(width) + ' ' + cssNumber(height) + '">',
    ...(layout.clipped && text.boxWidth && text.boxHeight ? ['  <clipPath id="' + escapeHtmlAttribute(className) + '-clip"><rect x="' + cssNumber(text.x) + '" y="' + cssNumber(text.y) + '" width="' + cssNumber(text.boxWidth) + '" height="' + cssNumber(text.boxHeight) + '" /></clipPath>'] : []),
    // With `xml:space="preserve"`, indentation between `<text>` and `<tspan>`
    // becomes live trailing/leading spaces that shift right-to-left lines.
    ...(hasRtl ? [textOpen + tspans.join('') + '</text>'] : [textOpen, ...tspans, '  </text>']),
    '</svg>',
  ].join('\n');
}

export function textLayerClipboardPayload(
  format: TextLayerClipboardFormat,
  text: TextContent,
  layerName: string,
  width: number,
  height: number,
): TextLayerClipboardPayload {
  if (format === 'text') {
    return {
      errorMessage: 'Could not copy text content.',
      successMessage: 'Copied text content',
      text: textLayerPlainText(text),
    };
  }

  if (format === 'css') {
    return {
      errorMessage: 'Could not copy text CSS.',
      successMessage: 'Copied text CSS',
      text: textLayerCss(text, textLayerCssSelector(layerName)),
    };
  }

  if (format === 'html') {
    return {
      errorMessage: 'Could not copy text HTML.',
      successMessage: 'Copied text HTML',
      text: textLayerHtml(text, layerName),
    };
  }

  if (format === 'html-css') {
    return {
      errorMessage: 'Could not copy text HTML and CSS.',
      successMessage: 'Copied text HTML and CSS',
      text: textLayerHtmlCss(text, layerName),
    };
  }

  return {
    errorMessage: 'Could not copy text SVG.',
    successMessage: 'Copied text SVG',
    text: textLayerSvg(text, layerName, width, height),
  };
}

export function textLayerCss(text: TextContent, selector = `.${APP_SLUG}-text`): string {
  const cleanSelector = selector.trim() || `.${APP_SLUG}-text`;
  const safeColor = sanitizeCssColor(text.color) ?? DEFAULT_CSS_COLOR;
  const safeFontFamily = sanitizeCssFontFamily(text.fontFamily) ?? DEFAULT_CSS_FONT_FAMILY;
  const safeAlign = parseTextAlign(text.align) ?? 'left';
  const fontWeight = typeof text.fontWeight === 'number' ? Math.round(text.fontWeight).toString() : text.bold ? '700' : '400';
  const fontStretch = typeof text.fontStretch === 'number' ? cssNumber(text.fontStretch) + '%' : '100%';
  const fontStyle = text.italic ? 'italic' : 'normal';
  const layout = handoffTextLayout(text);
  const characterDefaults = resolveRunStyle(text, undefined);
  // Paragraph spacing lives on the `<p>` elements the HTML handoff emits, not
  // here: a margin on the layer's own block would move the layer, not space its
  // paragraphs. The indent does belong here — it is inherited and applies to
  // the first line of the block in the CSS-only handoff too.
  const paragraphDefaults = resolveParagraphStyle(text, undefined);
  const firstRightToLeft = layout.editingLines[0]?.rightToLeft ?? false;

  return [
    cleanSelector + ' {',
    '  position: absolute;',
    '  left: ' + cssNumber(text.x) + 'px;',
    '  top: ' + cssNumber(text.y) + 'px;',
    '  color: ' + safeColor + ';',
    '  font-family: ' + safeFontFamily + ';',
    '  font-size: ' + cssNumber(layout.effectiveFontSize) + 'px;',
    '  line-height: ' + cssNumber(layout.lineHeight / layout.effectiveFontSize) + ';',
    '  letter-spacing: ' + cssNumber(text.letterSpacing) + 'px;',
    '  font-weight: ' + fontWeight + ';',
    '  font-stretch: ' + fontStretch + ';',
    '  font-style: ' + fontStyle + ';',
    '  text-align: ' + safeAlign + ';',
    ...(firstRightToLeft ? ['  direction: rtl;'] : []),
    // DT6a layer defaults, emitted only when stated so every pre-DT6a layer's
    // rule stays byte-identical.
    ...(paragraphDefaults.firstLineIndent !== 0 ? ['  text-indent: ' + cssNumber(paragraphDefaults.firstLineIndent) + 'px;'] : []),
    ...(characterDefaults.underline || characterDefaults.strikethrough ? ['  text-decoration: ' + decorationValue(characterDefaults) + ';'] : []),
    ...(characterDefaults.caps === 'all' ? ['  text-transform: uppercase;'] : []),
    ...(characterDefaults.caps === 'small' ? ['  font-variant-caps: small-caps;'] : []),
    ...(!text.boxWidth && safeAlign !== 'left' ? ['  transform: translateX(' + (safeAlign === 'center' ? '-50%' : '-100%') + ');'] : []),
    ...(text.boxWidth ? ['  width: ' + cssNumber(text.boxWidth) + 'px;', '  overflow-wrap: anywhere;'] : []),
    ...(text.boxHeight ? ['  height: ' + cssNumber(text.boxHeight) + 'px;', '  overflow: ' + (text.overflow === 'visible' ? 'visible' : 'hidden') + ';'] : []),
    '  white-space: pre-wrap;',
    '}',
  ].join('\n');
}
