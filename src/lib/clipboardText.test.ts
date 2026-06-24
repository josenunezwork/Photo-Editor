import { describe, expect, it, vi } from 'vitest';

import {
  copyHexColorToClipboard,
  copyPaletteToClipboard,
  hexColorClipboardText,
  paletteClipboardText,
  parsePaletteClipboardText,
  readHexColorFromClipboard,
  readPaletteFromClipboard,
  type TextClipboard,
  type TextClipboardReader,
} from './clipboardText';

describe('clipboard text helpers', () => {
  it('normalizes HEX colors for clipboard display', () => {
    expect(hexColorClipboardText('#abc')).toBe('#AABBCC');
    expect(hexColorClipboardText('123456')).toBe('#123456');
    expect(hexColorClipboardText('not-a-color')).toBeNull();
  });

  it('writes normalized HEX text to the clipboard and returns it', async () => {
    const clipboard: TextClipboard = { writeText: vi.fn().mockResolvedValue(undefined) };

    await expect(copyHexColorToClipboard('#abc', clipboard)).resolves.toBe('#AABBCC');
    expect(clipboard.writeText).toHaveBeenCalledWith('#AABBCC');
  });

  it('rejects invalid colors before touching the clipboard', async () => {
    const clipboard: TextClipboard = { writeText: vi.fn().mockResolvedValue(undefined) };

    await expect(copyHexColorToClipboard('not-a-color', clipboard)).rejects.toThrow('valid HEX');
    expect(clipboard.writeText).not.toHaveBeenCalled();
  });

  it('rejects when text clipboard support is missing', async () => {
    await expect(copyHexColorToClipboard('#abc', null)).rejects.toThrow('clipboard is not supported');
  });

  it('formats palettes as deduped uppercase HEX lines', () => {
    expect(paletteClipboardText(['#abc', '#AABBCC', '123456', 'not-a-color'])).toBe('#AABBCC\n#123456');
    expect(paletteClipboardText(['not-a-color'])).toBeNull();
  });

  it('writes normalized palette text to the clipboard and returns the color count', async () => {
    const clipboard: TextClipboard = { writeText: vi.fn().mockResolvedValue(undefined) };

    await expect(copyPaletteToClipboard(['#abc', '#123456'], clipboard)).resolves.toBe(2);
    expect(clipboard.writeText).toHaveBeenCalledWith('#AABBCC\n#123456');
  });

  it('rejects empty palettes before touching the clipboard', async () => {
    const clipboard: TextClipboard = { writeText: vi.fn().mockResolvedValue(undefined) };

    await expect(copyPaletteToClipboard([], clipboard)).rejects.toThrow('Palette');
    expect(clipboard.writeText).not.toHaveBeenCalled();
  });

  it('parses palette text from copied lines, CSS snippets, commas, and shorthand colors', () => {
    expect(parsePaletteClipboardText('Colors:\n#ABC\nbackground: #123456; #abc, 778899')).toEqual([
      '#aabbcc',
      '#123456',
      '#778899',
    ]);
  });

  it('reads normalized palette colors from the text clipboard', async () => {
    const clipboard: TextClipboardReader = { readText: vi.fn().mockResolvedValue('#ABC\n#123456') };

    await expect(readPaletteFromClipboard(clipboard)).resolves.toEqual(['#aabbcc', '#123456']);
    expect(clipboard.readText).toHaveBeenCalledOnce();
  });

  it('reads the first normalized HEX color for active color paste', async () => {
    const clipboard: TextClipboardReader = { readText: vi.fn().mockResolvedValue('brand: #ABC; accent: #123456') };

    await expect(readHexColorFromClipboard(clipboard)).resolves.toBe('#aabbcc');
    expect(clipboard.readText).toHaveBeenCalledOnce();
  });

  it('rejects unsupported or empty palette reads', async () => {
    const clipboard: TextClipboardReader = { readText: vi.fn().mockResolvedValue('no colors here') };

    await expect(readPaletteFromClipboard(null)).rejects.toThrow('clipboard is not supported');
    await expect(readPaletteFromClipboard(clipboard)).rejects.toThrow('valid HEX');
  });
});
