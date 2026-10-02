import type { Layer } from '@/model/Layer';
import type { BlendMode } from '@/model/types';
import { layerCssCopySuccess, layerHtmlCopySuccess, layerHtmlCssCopySuccess } from './layerCssCopy';

export interface LayerCssClipboardPayload {
  errorMessage: string;
  successMessage: string;
  text: string;
}

export type LayerClipboardFormat = 'css' | 'html' | 'html-css';

const CSS_BLEND_MODES = new Set<BlendMode>([
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
  'color-dodge',
  'color-burn',
  'hard-light',
  'soft-light',
  'difference',
  'exclusion',
  'hue',
  'saturation',
  'color',
  'luminosity',
]);

function cssNumber(value: number, digits = 2): string {
  if (!Number.isFinite(value)) {
    return '0';
  }

  return Number(value.toFixed(digits)).toString();
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 1;
  }

  return Math.min(1, Math.max(0, value));
}

export function layerCssSelector(layerName: string): string {
  const slug = layerName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  return '.' + (slug || 'gimpshop-layer');
}

export function layerCssClassName(layerName: string): string {
  return layerCssSelector(layerName).slice(1);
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

function cssBlendMode(blendMode: BlendMode): string | null {
  return CSS_BLEND_MODES.has(blendMode) ? blendMode : null;
}

export function layerCss(layer: Layer, selector = layerCssSelector(layer.name)): string {
  const cleanSelector = selector.trim() || '.gimpshop-layer';
  const blendMode = cssBlendMode(layer.blendMode);
  const rotationDegrees = Number.isFinite(layer.rotation) ? layer.rotation * 180 / Math.PI : 0;
  const lines = [
    cleanSelector + ' {',
    '  position: absolute;',
    '  left: ' + cssNumber(layer.offset.x) + 'px;',
    '  top: ' + cssNumber(layer.offset.y) + 'px;',
    '  width: ' + cssNumber(layer.size.w) + 'px;',
    '  height: ' + cssNumber(layer.size.h) + 'px;',
    '  opacity: ' + cssNumber(clamp01(layer.opacity), 3) + ';',
  ];

  if (Math.abs(rotationDegrees) > 0.0001) {
    lines.push('  transform-origin: top left;');
    lines.push('  transform: rotate(' + cssNumber(rotationDegrees, 3) + 'deg);');
  }

  if (blendMode) {
    lines.push('  mix-blend-mode: ' + blendMode + ';');
  }

  if (!layer.visible) {
    lines.push('  display: none;');
  }

  lines.push('}');
  return lines.join('\n');
}

export function layerHtml(layer: Layer): string {
  const label = layer.name.trim() || 'Layer';

  return '<div class="' + layerCssClassName(layer.name) + '" aria-label="' + escapeHtmlAttribute(label) + '"></div>';
}

export function layerHtmlCss(layer: Layer): string {
  return [
    '<style>',
    layerCss(layer, layerCssSelector(layer.name)),
    '</style>',
    '',
    layerHtml(layer),
  ].join('\n');
}

export function layerClipboardPayload(format: LayerClipboardFormat, layer: Layer): LayerCssClipboardPayload {
  if (format === 'html') {
    return {
      errorMessage: 'Could not copy layer HTML.',
      successMessage: layerHtmlCopySuccess(layer.name),
      text: layerHtml(layer),
    };
  }

  if (format === 'html-css') {
    return {
      errorMessage: 'Could not copy layer HTML and CSS.',
      successMessage: layerHtmlCssCopySuccess(layer.name),
      text: layerHtmlCss(layer),
    };
  }

  return {
    errorMessage: 'Could not copy layer CSS.',
    successMessage: layerCssCopySuccess(layer.name),
    text: layerCss(layer, layerCssSelector(layer.name)),
  };
}

export function layerCssClipboardPayload(layer: Layer): LayerCssClipboardPayload {
  return layerClipboardPayload('css', layer);
}
