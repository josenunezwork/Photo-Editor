import { describe, expect, it } from 'vitest';

import { createRasterLayer } from '@/model/Layer';
import { layerCssCopySuccess, layerHtmlCopySuccess, layerHtmlCssCopySuccess } from './layerCssCopy';

import {
  layerClipboardPayload,
  layerCss,
  layerCssClassName,
  layerCssSelector,
  layerHtml,
  layerHtmlCss,
} from './layerCss';

describe('layerCss', () => {
  it('builds reusable CSS selectors from layer names', () => {
    expect(layerCssSelector('Hero photo layer')).toBe('.hero-photo-layer');
    expect(layerCssClassName('  Product/Card 01! ')).toBe('product-card-01');
    expect(layerCssSelector('***')).toBe('.gimpshop-layer');
  });

  it('formats layer geometry as an absolute-positioned CSS rule', () => {
    const layer = createRasterLayer({
      blendMode: 'multiply',
      height: 120.25,
      id: 'hero',
      name: 'Hero photo layer',
      offset: { x: 12.345, y: -6.789 },
      opacity: 0.625,
      rotation: Math.PI / 12,
      width: 240.5,
    });

    expect(layerCss(layer, '.hero')).toBe([
      '.hero {',
      '  position: absolute;',
      '  left: 12.35px;',
      '  top: -6.79px;',
      '  width: 240.5px;',
      '  height: 120.25px;',
      '  opacity: 0.625;',
      '  transform-origin: center;',
      '  transform: rotate(15deg);',
      '  mix-blend-mode: multiply;',
      '}',
    ].join('\n'));
  });

  it('omits unsupported blend modes and marks hidden layers', () => {
    const layer = createRasterLayer({
      blendMode: 'legacy-grain-merge',
      height: 80,
      name: 'Hidden legacy layer',
      visible: false,
      width: 120,
    });

    expect(layerCss(layer)).toBe([
      '.hidden-legacy-layer {',
      '  position: absolute;',
      '  left: 0px;',
      '  top: 0px;',
      '  width: 120px;',
      '  height: 80px;',
      '  opacity: 1;',
      '  display: none;',
      '}',
    ].join('\n'));
  });

  it('normalizes non-finite geometry and opacity defensively', () => {
    const layer = createRasterLayer({
      height: 80,
      name: 'Invalid geometry',
      offset: { x: Number.NaN, y: Number.POSITIVE_INFINITY },
      opacity: Number.NaN,
      rotation: Number.NaN,
      width: 120,
    });

    expect(layerCss(layer, '  ')).toContain([
      '.gimpshop-layer {',
      '  position: absolute;',
      '  left: 0px;',
      '  top: 0px;',
      '  width: 120px;',
      '  height: 80px;',
      '  opacity: 1;',
    ].join('\n'));
  });

  it('formats layer HTML with a reusable class and escaped label', () => {
    const layer = createRasterLayer({ height: 50, name: 'Hero <Photo> & "Card"', width: 100 });

    expect(layerHtml(layer)).toBe('<div class="hero-photo-card" aria-label="Hero &lt;Photo&gt; &amp; &quot;Card&quot;"></div>');
  });

  it('formats paste-ready layer HTML and CSS snippets', () => {
    const layer = createRasterLayer({ height: 50, name: 'Card Art', width: 100 });

    expect(layerHtmlCss(layer)).toBe([
      '<style>',
      layerCss(layer, '.card-art'),
      '</style>',
      '',
      '<div class="card-art" aria-label="Card Art"></div>',
    ].join('\n'));
  });

  it('builds clipboard payloads for Properties handoff actions', () => {
    const layer = createRasterLayer({ height: 50, name: 'Card Art', width: 100 });

    expect(layerClipboardPayload('css', layer)).toMatchObject({
      successMessage: layerCssCopySuccess(layer.name),
      text: layerCss(layer, '.card-art'),
    });
    expect(layerClipboardPayload('html', layer)).toMatchObject({
      successMessage: layerHtmlCopySuccess(layer.name),
      text: layerHtml(layer),
    });
    expect(layerClipboardPayload('html-css', layer)).toMatchObject({
      successMessage: layerHtmlCssCopySuccess(layer.name),
      text: layerHtmlCss(layer),
    });
  });
});

describe('layerCss rotation origin', () => {
  it('rotates about the box center, as the layer model does', () => {
    const layer = createRasterLayer({ height: 40, name: 'Tilted', rotation: Math.PI / 6, width: 100 });

    expect(layerCss(layer)).toContain('transform-origin: center;');
    expect(layerCss(layer)).not.toContain('top left');
  });
});
