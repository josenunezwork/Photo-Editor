import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';

import { StreamingRgbPngWriter } from './photoMosaicStreamingPng';
import { buildTiledMosaicPdfChunks, computeMosaicPdfLayout, streamTiledMosaicPdf } from './photoMosaicTiledPdf';

function concatChunks(chunks: readonly Uint8Array[]): Uint8Array {
  const total = chunks.reduce((acc, c) => acc + c.byteLength, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

describe('photoMosaic streaming PNG and tiled A2/A1 PDF print writers', () => {
  it('streams a multi-strip 300 DPI RGB PNG that decodes back pixel-for-pixel', async () => {
    const width = 48;
    const height = 36;
    const chunks: Uint8Array[] = [];
    const writer = new StreamingRgbPngWriter({
      width,
      height,
      dpi: 300,
      onChunk: (chunk) => { chunks.push(chunk); },
    });

    await writer.init();
    const expected = new Uint8Array(width * height * 4);
    // Feed in three 12-row strips to verify multi-strip streaming boundaries.
    for (let stripY = 0; stripY < height; stripY += 12) {
      const strip = new Uint8Array(width * 12 * 4);
      for (let y = 0; y < 12; y += 1) {
        const gy = stripY + y;
        for (let x = 0; x < width; x += 1) {
          const r = (x * 5 + gy * 3) & 0xff;
          const g = (gy * 7 + 19) & 0xff;
          const b = ((x ^ gy) * 9) & 0xff;
          const sOff = (y * width + x) * 4;
          const eOff = (gy * width + x) * 4;
          strip[sOff] = r; strip[sOff + 1] = g; strip[sOff + 2] = b; strip[sOff + 3] = 255;
          expected[eOff] = r; expected[eOff + 1] = g; expected[eOff + 2] = b; expected[eOff + 3] = 255;
        }
      }
      await writer.pushRgbaStrip(strip, 12);
    }
    await writer.finish();

    const pngBytes = concatChunks(chunks);
    expect(writer.totalBytesWritten).toBe(pngBytes.byteLength);

    // Check pHYs chunk (300 DPI = 11811 px/m) is present in the output bytes.
    const latin1 = new TextDecoder('latin1').decode(pngBytes);
    expect(latin1).toContain('IHDR');
    expect(latin1).toContain('pHYs');
    expect(latin1).toContain('IDAT');
    expect(latin1).toContain('IEND');

    const decoded = PNG.sync.read(Buffer.from(pngBytes));
    expect(decoded.width).toBe(width);
    expect(decoded.height).toBe(height);
    expect(Buffer.compare(decoded.data, Buffer.from(expected))).toBe(0);
  });

  it('rejects dimensions beyond the 20,000 px print ceiling', () => {
    expect(() => new StreamingRgbPngWriter({ width: 20_001, height: 100, onChunk: () => undefined })).toThrow();
    expect(() => new StreamingRgbPngWriter({ width: 20_000, height: 15_000, onChunk: () => undefined })).not.toThrow();
  });

  it('computes exact ISO A2 and A1 300 DPI layouts and builds a multi-strip tiled PDF 1.7', async () => {
    const a2Portrait = computeMosaicPdfLayout('a2', 2000, 3000, 300, 10);
    expect(a2Portrait.orientation).toBe('portrait');
    expect(a2Portrait.pageWidthMm).toBe(420);
    expect(a2Portrait.pageHeightMm).toBe(594);
    expect(a2Portrait.pageWidthPt).toBeCloseTo(1190.5512, 2);
    expect(a2Portrait.pageHeightPt).toBeCloseTo(1683.7795, 2);
    expect(a2Portrait.artworkHeightPx).toBeGreaterThan(6000);

    const a1Landscape = computeMosaicPdfLayout('a1', 3000, 2000, 300, 10);
    expect(a1Landscape.orientation).toBe('landscape');
    expect(a1Landscape.pageWidthMm).toBe(841);
    expect(a1Landscape.pageHeightMm).toBe(594);
    expect(a1Landscape.pageWidthPt).toBeCloseTo(2383.937, 2);
    expect(a1Landscape.pageHeightPt).toBeCloseTo(1683.7795, 2);
    expect(a1Landscape.artworkWidthPx).toBeGreaterThan(9000);

    // Build a real multi-strip tiled PDF with minimal valid SOI..EOI JPEG payloads.
    const smallLayout = computeMosaicPdfLayout('a2', 1200, 900, 72, 10);
    const fakeJpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02, 0xff, 0xd9]);
    let stripsRendered = 0;
    const chunks = await buildTiledMosaicPdfChunks({
      layout: smallLayout,
      stripHeightPx: 300,
      renderStripJpeg: async () => {
        stripsRendered += 1;
        return fakeJpeg;
      },
    });
    expect(stripsRendered).toBeGreaterThan(2);

    const pdfText = new TextDecoder('latin1').decode(concatChunks(chunks));
    expect(pdfText.startsWith('%PDF-1.7\n')).toBe(true);
    expect(pdfText).toContain('/MediaBox [0 0 1683.7795 1190.5512]');
    expect(pdfText).toContain('/ICCBased 5 0 R');
    expect(pdfText).toContain('/Im0 6 0 R');
    expect(pdfText).toContain('/Im1 7 0 R');
    expect(pdfText).toContain('/Filter /DCTDecode');
    expect(pdfText).toContain('xref\n');
    expect(pdfText.trimEnd().endsWith('%%EOF')).toBe(true);
  });

  it('streams each PDF strip immediately to onChunk before rendering the next strip', async () => {
    const layout = computeMosaicPdfLayout('a2', 1200, 900, 72, 10);
    const fakeJpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02, 0xff, 0xd9]);
    let chunksAtSecondStrip = 0;
    let totalChunks = 0;
    const { totalBytes, stripCount } = await streamTiledMosaicPdf({
      layout,
      stripHeightPx: 300,
      onChunk: () => { totalChunks += 1; },
      renderStripJpeg: async (idx) => {
        if (idx === 1) chunksAtSecondStrip = totalChunks;
        return fakeJpeg;
      },
    });
    expect(stripCount).toBeGreaterThan(2);
    expect(totalBytes).toBeGreaterThan(200);
    // Header + ICC profile + strip 0 XObject were already streamed before strip 1 began rendering.
    expect(chunksAtSecondStrip).toBeGreaterThan(5);
  });

  it('aborts tiled PDF rendering immediately when cancelled', async () => {
    const controller = new AbortController();
    const layout = computeMosaicPdfLayout('a1', 1200, 900, 72, 10);
    let calls = 0;
    await expect(
      buildTiledMosaicPdfChunks({
        layout,
        stripHeightPx: 256,
        signal: controller.signal,
        renderStripJpeg: async () => {
          calls += 1;
          controller.abort();
          return Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]);
        },
      }),
    ).rejects.toThrow();
    expect(calls).toBe(1);
  });
});
