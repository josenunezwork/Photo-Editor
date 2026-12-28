import { afterEach, describe, expect, it, vi } from 'vitest';

import { encodePixelsToBlob } from './exportFormats';
import { setWebpEncoder } from './exportEncoders';

const TEST_WEBP = new Uint8Array([...'RIFF\0\0\0\0WEBP'].map((letter) => letter.charCodeAt(0)));

function installWebpCanvasMocks() {
  const convertCalls: Array<{ quality: number | undefined; type: string | undefined }> = [];

  class MockImageData {
    readonly colorSpace = 'srgb' as const;
    constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {}
  }

  class MockOffscreenCanvas {
    readonly context: OffscreenCanvasRenderingContext2D;
    constructor(readonly width: number, readonly height: number) {
      this.context = {
        drawImage: vi.fn(),
        getImageData: vi.fn(),
        imageSmoothingEnabled: false,
        imageSmoothingQuality: 'low',
        putImageData: vi.fn(),
      } as unknown as OffscreenCanvasRenderingContext2D;
    }
    getContext(): OffscreenCanvasRenderingContext2D { return this.context; }
    async convertToBlob(options?: ImageEncodeOptions): Promise<Blob> {
      convertCalls.push({ quality: options?.quality, type: options?.type });
      return new Blob([TEST_WEBP], { type: options?.type ?? 'image/webp' });
    }
  }

  vi.stubGlobal('ImageData', MockImageData);
  vi.stubGlobal('OffscreenCanvas', MockOffscreenCanvas);
  return { convertCalls };
}

/**
 * Builds a full-size frame with a realistic localized block of thin red letter strokes on a white banner
 * (matching the score's `thin colored words` layout, rather than a full-width stripe).
 */
function largeFrame(width: number, height: number, withRedLetters: boolean) {
  const data = new Uint8Array(width * height * 4);
  data.fill(255);
  if (withRedLetters) {
    // 4 lines of ~2 px thin red letter strokes inside a 480x112 px banner (~75 spoiled blocks, below blocks/500 at 12.8 MP).
    const boxLeft = 16;
    const boxRight = Math.min(width - 16, 496);
    for (let line = 0; line < 4; line += 1) {
      const top = 16 + line * 28;
      for (let y = top; y < top + 14 && y < height; y += 1) {
        for (let x = boxLeft; x < boxRight; x += 1) {
          // Vertical glyph stems (2 px wide every 7 px) and top/middle crossbars.
          const isStem = (x - boxLeft) % 7 < 2;
          const isBar = (y - top < 2 || (y - top >= 6 && y - top < 8)) && (x - boxLeft) % 7 < 5;
          if (!isStem && !isBar) continue;
          const at = (y * width + x) * 4;
          data[at] = 210;
          data[at + 1] = 0;
          data[at + 2] = 20;
        }
      }
    }
  }
  return { width, height, data };
}

describe('large WebP sharp-color megapixel cap', () => {
  afterEach(() => {
    setWebpEncoder(null);
    vi.unstubAllGlobals();
  });

  it('uses sharp color for localized red letters up to 13 MP while plain frames and larger frames stay on the canvas', async () => {
    const { convertCalls } = installWebpCanvasMocks();
    const encoder = vi.fn(async (..._given: unknown[]) => TEST_WEBP);
    setWebpEncoder(encoder);
    const save = (width: number, height: number, withRedLetters: boolean) =>
      encodePixelsToBlob(largeFrame(width, height, withRedLetters), { format: 'webp', quality: 0.82, omitColorProfile: true });

    // Plain 10.7 MP photo stays on the canvas.
    await save(4000, 2667, false);
    expect(encoder).not.toHaveBeenCalled();
    expect(convertCalls.at(-1)).toEqual({ quality: 0.82, type: 'image/webp' });

    // 10.7 MP (3:2 4000 px) and 12.8 MP (4:5 4000 px) frames with localized red text use sharp color.
    await save(4000, 2667, true);
    await save(3199, 4000, true);
    expect(encoder.mock.calls.map((given) => given.slice(1))).toEqual([
      [4000, 2667, 82, true],
      [3199, 4000, 82, true],
    ]);

    // Above 13 MP stays on the canvas so encode time and WASM memory stay bounded.
    encoder.mockClear();
    convertCalls.length = 0;
    await save(4500, 3000, true);
    expect(encoder).not.toHaveBeenCalled();
    expect(convertCalls).toEqual([{ quality: 0.82, type: 'image/webp' }]);
  });
});
