import type { TextContent } from '@/model/Layer';

/**
 * Render a text layer's content to straight-alpha sRGB RGBA pixels (doc-sized), via canvas2d.
 * The result is uploaded to the layer texture (the editor treats paint/place bytes as sRGB on import).
 */
export function renderTextToPixels(text: TextContent, width: number, height: number): Uint8Array {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, width);
  canvas.height = Math.max(1, height);
  const ctx = canvas.getContext('2d');

  if (!ctx) {
    return new Uint8Array(canvas.width * canvas.height * 4);
  }

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = text.color;
  ctx.textBaseline = 'top';
  ctx.textAlign = text.align;
  const weightValue = typeof text.fontWeight === 'number' && Number.isFinite(text.fontWeight)
    ? Math.min(1000, Math.max(1, text.fontWeight))
    : text.bold ? 700 : 400;
  const weight = Math.round(weightValue).toString();
  const style = text.italic ? 'italic' : 'normal';
  ctx.font = `${style} ${weight} ${Math.max(1, text.fontSize)}px ${text.fontFamily}`;
  if ('fontStretch' in ctx) {
    (ctx as unknown as { fontStretch: string }).fontStretch = `${Math.min(200, Math.max(50, text.fontStretch || 100)).toString()}%`;
  }

  const lineHeight = text.fontSize * (text.lineHeight || 1.25);
  const letterSpacing = Number.isFinite(text.letterSpacing) ? text.letterSpacing : 0;
  const lines = text.content.split('\n');

  lines.forEach((line, index) => {
    drawTextLine(ctx, line, text.x, text.y + index * lineHeight, text.align, letterSpacing);
  });

  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  return new Uint8Array(data.buffer.slice(0));
}

function lineWidth(ctx: CanvasRenderingContext2D, line: string, letterSpacing: number): number {
  const glyphs = Array.from(line);

  if (glyphs.length === 0) {
    return 0;
  }

  return glyphs.reduce((total, glyph) => total + ctx.measureText(glyph).width, 0) + Math.max(0, glyphs.length - 1) * letterSpacing;
}

function drawTextLine(
  ctx: CanvasRenderingContext2D,
  line: string,
  x: number,
  y: number,
  align: TextContent['align'],
  letterSpacing: number,
): void {
  if (letterSpacing === 0) {
    ctx.fillText(line, x, y);
    return;
  }

  const glyphs = Array.from(line);

  if (glyphs.length === 0) {
    return;
  }

  const width = lineWidth(ctx, line, letterSpacing);
  let cursor = align === 'center' ? x - width / 2 : align === 'right' ? x - width : x;

  for (const glyph of glyphs) {
    ctx.fillText(glyph, cursor, y);
    cursor += ctx.measureText(glyph).width + letterSpacing;
  }
}
