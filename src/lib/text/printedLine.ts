export interface PrintedLinePixels {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

/** Draws one line of dark text on a white box at the given pixel size, trimming with an ellipsis if it would overflow. */
export function drawPrintedLine(text: string, fontSizePx: number, width: number, height: number): PrintedLinePixels {
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Print text context is unavailable.');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#2e2e2e';
  ctx.font = `${fontSizePx.toFixed(1)}px Helvetica, Arial, sans-serif`;
  const letters = [...text];
  let shown = text;
  while (letters.length > 1 && ctx.measureText(shown).width > width) {
    letters.pop();
    shown = `${letters.join('').trimEnd()}…`;
  }
  ctx.fillText(shown, 0, fontSizePx * 0.98);
  const img = ctx.getImageData(0, 0, width, height);
  return { width: img.width, height: img.height, data: new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength) };
}
