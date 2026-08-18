import { resolveRunStyle, type ResolvedRunStyle, type TextContent } from '@/model/Layer';
import { resolveTextEditingLayout, type TextEditingLayout, type TextFragment } from './text';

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
  const applyStyle = (style: ResolvedRunStyle) => { current = style; context.font = (style.italic ? 'italic ' : '') + Math.round(style.fontWeight).toString() + ' ' + style.fontSize.toString() + 'px ' + style.fontFamily; if ('fontStretch' in context) (context as unknown as { fontStretch: string }).fontStretch = style.fontStretch.toString() + '%'; };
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
  if (!text.runs || text.runs.length === 0) {
    return layout.lines.slice(0, layout.maxLines).map((source) => ({ source }));
  }

  return layout.editingLines.slice(0, layout.maxLines).map((line) => ({ source: text.content.slice(line.start, line.end), line }));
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
  if (style.fontFamily !== base.fontFamily) overrides.push(['font-family', style.fontFamily]);
  if (style.fontSize !== base.fontSize) overrides.push(['font-size', cssNumber(style.fontSize) + 'px']);
  if (style.color !== base.color) overrides.push(['fill', style.color]);
  if (style.fontWeight !== base.fontWeight) overrides.push(['font-weight', Math.round(style.fontWeight).toString()]);
  if (style.fontStretch !== base.fontStretch) overrides.push(['font-stretch', cssNumber(style.fontStretch) + '%']);
  if (style.italic !== base.italic) overrides.push(['font-style', style.italic ? 'italic' : 'normal']);
  if (style.letterSpacing !== base.letterSpacing) overrides.push(['letter-spacing', cssNumber(style.letterSpacing) + 'px']);
  return overrides;
}

export function textLayerCssSelector(layerName: string): string {
  const slug = layerName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  return '.' + (slug || 'gimpshop-text');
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

export function textLayerHtml(text: TextContent, layerName: string): string {
  const layout = handoffTextLayout(text);
  const body = handoffLines(text, layout).map(({ source, line }) => (!line || line.uniform
    ? escapeHtmlText(source)
    : line.fragments.map((fragment) => {
      const overrides = fragmentStyleOverrides(text, fragment).map(([property, value]) => (property === 'fill' ? 'color' : property) + ': ' + value + ';').join(' ');
      return overrides ? '<span style="' + escapeHtmlAttribute(overrides) + '">' + escapeHtmlText(fragment.text) + '</span>' : escapeHtmlText(fragment.text);
    }).join('') + escapeHtmlText(text.content.slice(line.paintEnd, line.end)))).join('\n');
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

export function textLayerSvg(text: TextContent, layerName: string, width: number, height: number): string {
  const className = textLayerCssClassName(layerName);
  const textAnchor = text.align === 'center' ? 'middle' : text.align === 'right' ? 'end' : 'start';
  const layout = handoffTextLayout(text);
  // A uniform line keeps its single flat tspan; only a mixed line nests
  // per-fragment tspans, which inherit everything they do not override.
  const tspans = handoffLines(text, layout).map(({ source, line }, index) => {
    const open = '    <tspan x="' + cssNumber(layout.anchorX) + '" dy="' + (index === 0 ? '0' : cssNumber(layout.lineHeight) + 'px') + '">';
    if (!line || line.uniform) return open + escapeHtmlText(source) + '</tspan>';
    const body = line.fragments.map((fragment) => {
      const overrides = fragmentStyleOverrides(text, fragment).map(([property, value]) => ' ' + property + '="' + escapeHtmlAttribute(value) + '"').join('');
      return overrides ? '<tspan' + overrides + '>' + escapeHtmlText(fragment.text) + '</tspan>' : escapeHtmlText(fragment.text);
    }).join('');
    return open + body + escapeHtmlText(text.content.slice(line.paintEnd, line.end)) + '</tspan>';
  });
  const fontWeight = typeof text.fontWeight === 'number' ? Math.round(text.fontWeight).toString() : text.bold ? '700' : '400';
  const fontStretch = typeof text.fontStretch === 'number' ? cssNumber(text.fontStretch) + '%' : '100%';

  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="' + cssNumber(width) + '" height="' + cssNumber(height) + '" viewBox="0 0 ' + cssNumber(width) + ' ' + cssNumber(height) + '">',
    ...(layout.clipped && text.boxWidth && text.boxHeight ? ['  <clipPath id="' + escapeHtmlAttribute(className) + '-clip"><rect x="' + cssNumber(text.x) + '" y="' + cssNumber(text.y) + '" width="' + cssNumber(text.boxWidth) + '" height="' + cssNumber(text.boxHeight) + '" /></clipPath>'] : []),
    '  <text class="' + escapeHtmlAttribute(className) + '" x="' + cssNumber(layout.anchorX) + '" y="' + cssNumber(layout.anchorY) + '" dominant-baseline="text-before-edge"' + (layout.clipped ? ' clip-path="url(#' + escapeHtmlAttribute(className) + '-clip)"' : '') + ' fill="' + escapeHtmlAttribute(text.color) + '" font-family="' + escapeHtmlAttribute(text.fontFamily) + '" font-size="' + cssNumber(layout.effectiveFontSize) + '" font-weight="' + fontWeight + '" font-stretch="' + fontStretch + '" font-style="' + (text.italic ? 'italic' : 'normal') + '" letter-spacing="' + cssNumber(text.letterSpacing) + '" text-anchor="' + textAnchor + '" xml:space="preserve">',
    ...tspans,
    '  </text>',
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

export function textLayerCss(text: TextContent, selector = '.gimpshop-text'): string {
  const cleanSelector = selector.trim() || '.gimpshop-text';
  const fontWeight = typeof text.fontWeight === 'number' ? Math.round(text.fontWeight).toString() : text.bold ? '700' : '400';
  const fontStretch = typeof text.fontStretch === 'number' ? cssNumber(text.fontStretch) + '%' : '100%';
  const fontStyle = text.italic ? 'italic' : 'normal';
  const layout = handoffTextLayout(text);

  return [
    cleanSelector + ' {',
    '  position: absolute;',
    '  left: ' + cssNumber(text.x) + 'px;',
    '  top: ' + cssNumber(text.y) + 'px;',
    '  color: ' + text.color + ';',
    '  font-family: ' + text.fontFamily + ';',
    '  font-size: ' + cssNumber(layout.effectiveFontSize) + 'px;',
    '  line-height: ' + cssNumber(layout.lineHeight / layout.effectiveFontSize) + ';',
    '  letter-spacing: ' + cssNumber(text.letterSpacing) + 'px;',
    '  font-weight: ' + fontWeight + ';',
    '  font-stretch: ' + fontStretch + ';',
    '  font-style: ' + fontStyle + ';',
    '  text-align: ' + text.align + ';',
    ...(!text.boxWidth && text.align !== 'left' ? ['  transform: translateX(' + (text.align === 'center' ? '-50%' : '-100%') + ');'] : []),
    ...(text.boxWidth ? ['  width: ' + cssNumber(text.boxWidth) + 'px;', '  overflow-wrap: anywhere;'] : []),
    ...(text.boxHeight ? ['  height: ' + cssNumber(text.boxHeight) + 'px;', '  overflow: ' + (text.overflow === 'visible' ? 'visible' : 'hidden') + ';'] : []),
    '  white-space: pre-wrap;',
    '}',
  ].join('\n');
}
