import type { CSSProperties } from 'react';

import type { LayerStylePreset } from '@/engine/layerStylePresets';

/** Preset sizes are drawn for headline type; a sample letter is about a quarter of that. */
const SCALE = 0.26;

/**
 * A style preset as CSS on a sample letter, so a tile shows the finish instead of naming it. A sketch, not the
 * renderer: bevels and inner shadows become a light and a dark edge.
 */
export function layerStyleSampleCss(styles: LayerStylePreset['styles']): CSSProperties {
  const filters: string[] = [];
  const css: CSSProperties = {};
  for (const { type, params, enabled } of styles) {
    if (enabled === false) continue;
    const number = (name: string) => (typeof params[name] === 'number' ? params[name] : 0);
    const ink = (name = 'color') => `color-mix(in srgb, ${String(params[name])} ${Math.round(number('opacity') * 100).toString()}%, transparent)`;
    const px = (value: number) => (value * SCALE).toFixed(1) + 'px';
    const turn = (number('angle') * Math.PI) / 180;
    if (type === 'drop-shadow') {
      filters.push(`drop-shadow(${px(-Math.cos(turn) * number('distance'))} ${px(Math.sin(turn) * number('distance'))} ${px(number('size') / 2)} ${ink()})`);
    } else if (type === 'outer-glow') {
      filters.push(`drop-shadow(0 0 ${px(number('size'))} ${ink()})`);
    } else if (type === 'stroke' && !css.backgroundImage) {
      css.WebkitTextStroke = `${Math.max(1, number('width') * SCALE * 1.4).toFixed(1)}px ${ink()}`;
      css.paintOrder = 'stroke fill';
    } else if (type === 'color-overlay') {
      css.color = `color-mix(in srgb, ${String(params.color)} ${Math.round(number('opacity') * 100).toString()}%, currentColor)`;
    } else if (type === 'gradient-overlay') {
      css.backgroundImage = `linear-gradient(${ink('color1')}, ${ink('color2')})`;
      css.backgroundClip = 'text';
      css.color = 'transparent';
    } else if (type === 'bevel-emboss') {
      filters.push(`drop-shadow(-0.5px -0.5px 0 ${ink('highlightColor')})`, `drop-shadow(0.8px 0.8px 0 ${ink('shadowColor')})`);
    } else if (type === 'inner-shadow' && !css.backgroundImage) {
      css.backgroundImage = `linear-gradient(135deg, ${ink()}, transparent 55%), linear-gradient(currentColor, currentColor)`;
      css.backgroundClip = 'text';
      css.WebkitTextFillColor = 'transparent';
    }
  }
  if (filters.length) css.filter = filters.join(' ');
  return css;
}
