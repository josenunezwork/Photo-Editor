import { resolveRunStyle, type ResolvedRunStyle, type TextContent } from '@/model/Layer';
import { applyTextCanvasFont, resolveTextEditingLayout, type TextEditingLayout } from './text';
import { activeTextBend, bentTextFrameBox } from './textBend';

export interface TextFrameBox { readonly x: number; readonly y: number; readonly w: number; readonly h: number }

export function measureTextEditingLayout(text: TextContent): TextEditingLayout {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  // The measurer must reflect whichever run the layout engine is measuring, not
  // just the layer default: a caret stop past a style boundary would otherwise
  // be measured under the wrong font and the caret would land in the wrong place.
  let current = resolveRunStyle(text, undefined);
  const fallback = { measureText: (value: string) => ({ width: Array.from(value).length * current.fontSize * 0.6 } as TextMetrics) };
  const estimate = (style: ResolvedRunStyle) => { current = style; };
  if (!context) return resolveTextEditingLayout(text, fallback, estimate);
  const applyStyle = (style: ResolvedRunStyle) => {
    current = style;
    applyTextCanvasFont(context, style);
  };
  return resolveTextEditingLayout(text, context, applyStyle);
}

/**
 * The box drawn round text, from its own origin: the lines with the height a caret has, not the ink. Ink would make the
 * box hop at every letter with a tail, and leave the caret and the selection standing out of it. The editor and the
 * finished text both take it from here, so nothing moves when typing ends. Bent words have it round their curve.
 */
export function textFrameBox(text: TextContent, layout: TextEditingLayout): TextFrameBox {
  const bend = activeTextBend(text), bent = bend && bentTextFrameBox(bend, layout, text);
  if (bent) return bent;
  const lines = layout.editingLines.slice(0, layout.maxLines);
  const h = text.boxHeight ?? Math.max(1, ...lines.map(line => line.top + line.height));
  if (text.boxWidth) return { x: 0, y: 0, w: text.boxWidth, h };
  const left = Math.min(...lines.map(line => line.left - text.x));
  const right = Math.max(...lines.map(line => line.left - text.x + Math.max(line.width, line.caretStops[line.caretStops.length - 1]?.x ?? 0)));
  return { x: left, y: 0, w: Math.max(1, right - left), h };
}
