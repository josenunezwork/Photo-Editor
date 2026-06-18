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
  const weight = text.bold ? '700' : '400';
  const style = text.italic ? 'italic' : 'normal';
  ctx.font = `${style} ${weight} ${Math.max(1, text.fontSize)}px ${text.fontFamily}`;

  const lineHeight = text.fontSize * (text.lineHeight || 1.25);
  const lines = text.content.split('\n');

  lines.forEach((line, index) => {
    ctx.fillText(line, text.x, text.y + index * lineHeight);
  });

  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  return new Uint8Array(data.buffer.slice(0));
}
