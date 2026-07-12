import type { TextContent } from '@/model/Layer';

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
  return '<div class="' + textLayerCssClassName(layerName) + '">' + escapeHtmlText(text.content) + '</div>';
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
  const lines = text.content.split('\n');
  const tspans = lines.map((line, index) => (
    '    <tspan x="' + cssNumber(text.x) + '" dy="' + (index === 0 ? '0' : cssNumber(text.fontSize * text.lineHeight) + 'px') + '">' + escapeHtmlText(line) + '</tspan>'
  ));
  const fontWeight = typeof text.fontWeight === 'number' ? Math.round(text.fontWeight).toString() : text.bold ? '700' : '400';
  const fontStretch = typeof text.fontStretch === 'number' ? cssNumber(text.fontStretch) + '%' : '100%';

  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="' + cssNumber(width) + '" height="' + cssNumber(height) + '" viewBox="0 0 ' + cssNumber(width) + ' ' + cssNumber(height) + '">',
    '  <text class="' + escapeHtmlAttribute(className) + '" x="' + cssNumber(text.x) + '" y="' + cssNumber(text.y) + '" fill="' + escapeHtmlAttribute(text.color) + '" font-family="' + escapeHtmlAttribute(text.fontFamily) + '" font-size="' + cssNumber(text.fontSize) + '" font-weight="' + fontWeight + '" font-stretch="' + fontStretch + '" font-style="' + (text.italic ? 'italic' : 'normal') + '" letter-spacing="' + cssNumber(text.letterSpacing) + '" text-anchor="' + textAnchor + '">',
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

  return [
    cleanSelector + ' {',
    '  position: absolute;',
    '  left: ' + cssNumber(text.x) + 'px;',
    '  top: ' + cssNumber(text.y) + 'px;',
    '  color: ' + text.color + ';',
    '  font-family: ' + text.fontFamily + ';',
    '  font-size: ' + cssNumber(text.fontSize) + 'px;',
    '  line-height: ' + cssNumber(text.lineHeight) + ';',
    '  letter-spacing: ' + cssNumber(text.letterSpacing) + 'px;',
    '  font-weight: ' + fontWeight + ';',
    '  font-stretch: ' + fontStretch + ';',
    '  font-style: ' + fontStyle + ';',
    '  text-align: ' + text.align + ';',
    '  white-space: pre-wrap;',
    '}',
  ].join('\n');
}
