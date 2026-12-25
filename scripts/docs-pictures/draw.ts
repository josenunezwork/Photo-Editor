// Runs in the page that was just taken a picture of, as one function: it may use nothing from outside itself.

export interface Drawing {
  /** The whole window as PNG, base64, in picture pixels. */
  readonly whole: string;
  /** The corner of the part that is kept; every pixel stays the one the app drew. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly maxBytes: number;
  /** In picture pixels from the corner of the part. */
  readonly numbers: readonly { readonly x: number; readonly y: number }[];
}

/** The part as .webp with round clear corners, as good as its weight allows. Base64; null when even a poor one is too heavy. */
export async function drawStill({ whole, x, y, width, height, maxBytes, numbers }: Drawing): Promise<{ data: string; quality: number } | null> {
  // The type library does not know these yet.
  const bytes = (Uint8Array as unknown as { fromBase64: (text: string) => Uint8Array<ArrayBuffer> }).fromBase64(whole);
  const window = await createImageBitmap(new Blob([bytes], { type: 'image/png' }), { colorSpaceConversion: 'none' });
  if (x < 0 || y < 0 || x + width > window.width || y + height > window.height) throw new Error('The view reaches over the edge of the page.');
  const canvas = new OffscreenCanvas(width, height);
  const c = canvas.getContext('2d')!;
  c.beginPath();
  // As round as the windows of the README's clips.
  c.roundRect(0, 0, width, height, (width * 14) / 1280);
  c.clip();
  c.drawImage(window, -x, -y);
  c.textAlign = 'center';
  c.textBaseline = 'alphabetic';
  c.font = '700 26px system-ui';
  numbers.forEach((at, index) => {
    c.fillStyle = 'rgb(0 0 0 / 0.55)';
    c.beginPath();
    c.arc(at.x, at.y, 25, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = '#fff';
    c.beginPath();
    c.arc(at.x, at.y, 21, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = '#161616';
    c.fillText((index + 1).toString(), at.x, at.y + 9);
  });
  for (let quality = 92; quality >= 60; quality -= 4) {
    const blob = await canvas.convertToBlob({ type: 'image/webp', quality: quality / 100 });
    if (blob.size <= maxBytes) return { data: (new Uint8Array(await blob.arrayBuffer()) as unknown as { toBase64: () => string }).toBase64(), quality };
  }
  return null;
}
