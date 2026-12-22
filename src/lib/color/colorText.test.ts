// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const context = { clearRect: vi.fn(), fillRect: vi.fn(), fillStyle: '', getImageData: vi.fn() };
const BROWSER: Readonly<Record<string, readonly number[]>> = {
  'hsl(210 50% 40%)': [51, 102, 153, 255],
  tomato: [255, 99, 71, 255],
  'hsl(0 100% 50% / 50%)': [255, 0, 0, 128],
  transparent: [0, 0, 0, 0],
};

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('CSS', { supports: (_: string, value: string) => value in BROWSER });
  context.getImageData.mockImplementation(() => ({ data: BROWSER[context.fillStyle] }));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as null);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('color text', () => {
  it('reads hex and rgb() without the browser, and any other CSS color with it', async () => {
    const { parseColorText } = await import('./colorText');
    expect(parseColorText('#ABC')).toBe('#aabbcc');
    expect(context.fillRect).not.toHaveBeenCalled();
    expect(parseColorText('--brand: hsl(210 50% 40%);')).toBe('#336699');
    expect(parseColorText('tomato', { alpha: true })).toBe('#ff6347ff');
  });

  it('refuses words that are no color, and a see-through color where there is no opacity', async () => {
    const { parseColorText } = await import('./colorText');
    expect(parseColorText('banana')).toBeNull();
    expect(parseColorText('transparent', { alpha: true })).toBeNull();
    expect(parseColorText('hsl(0 100% 50% / 50%)')).toBeNull();
    expect(parseColorText('hsl(0 100% 50% / 50%)', { alpha: true })).toBe('#ff000080');
  });

  it('lets a color be typed letter by letter', async () => {
    const { isPartialColorText } = await import('./colorText');
    for (const text of ['', '#3', 't', 'toma', 'hsl(', 'oklch(0.7 0.1', 'rgb(1,']) expect(isPartialColorText(text)).toBe(true);
    for (const text of ['#gg', '12!', 'red blue']) expect(isPartialColorText(text)).toBe(false);
  });
});
