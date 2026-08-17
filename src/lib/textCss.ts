import type { TextContent } from '@/model/Layer';
import { resolveTextLayout } from './text';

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

/** Handoff uses the same measurable layout contract as raster text when DOM canvas is present. */
function handoffTextLayout(text: TextContent) {
  let fontSize = text.fontSize;
  const measureText = (value: string) => ({ width: value.length * fontSize * 0.6 } as TextMetrics);
  if (typeof globalThis.document === 'undefined') return resolveTextLayout(text, { measureText }, (size) => { fontSize = size; });
  const context = globalThis.document.createElement('canvas').getContext('2d');
  if (!context) return resolveTextLayout(text, { measureText }, (size) => { fontSize = size; });
  const weight = Math.round(text.fontWeight ?? (text.bold ? 700 : 400));
  const setFont = (size: number) => { context.font = (text.italic ? 'italic ' : '') + weight.toString() + ' ' + size.toString() + 'px ' + text.fontFamily; if ('fontStretch' in context) (context as unknown as { fontStretch: string }).fontStretch = (text.fontStretch ?? 100).toString() + '%'; };
  setFont(fontSize);
  return resolveTextLayout(text, context, setFont);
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
  return '<div class="' + textLayerCssClassName(layerName) + '">' + escapeHtmlText(layout.lines.slice(0, layout.maxLines).join('\n')) + '</div>';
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
  const tspans = layout.lines.slice(0, layout.maxLines).map((line, index) => (
    '    <tspan x="' + cssNumber(layout.anchorX) + '" dy="' + (index === 0 ? '0' : cssNumber(layout.lineHeight) + 'px') + '">' + escapeHtmlText(line) + '</tspan>'
  ));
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
