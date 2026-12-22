import { CLIPBOARD_COPY } from './clipboardCopy';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  clipboardErrorMessage,
  copyHexColorToClipboard,
  copyPaletteToClipboard,
  copyTextToClipboard,
  hexColorClipboardText,
  paletteClipboardText,
  parsePaletteClipboardText,
  readHexColorFromClipboard,
  readPaletteFromClipboard,
  type TextClipboard,
  type TextClipboardReader,
} from './clipboardText';

describe('clipboard text helpers', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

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

  it('writes generic non-empty text to the clipboard', async () => {
    const clipboard: TextClipboard = { writeText: vi.fn().mockResolvedValue(undefined) };

    await expect(copyTextToClipboard('.title { color: red; }', clipboard)).resolves.toBeUndefined();
    expect(clipboard.writeText).toHaveBeenCalledWith('.title { color: red; }');
  });

  it('turns browser focus clipboard errors into an actionable message', () => {
    expect(clipboardErrorMessage(
      new Error("Failed to execute 'writeText' on 'Clipboard': Document is not focused."),
      'Could not copy contrast summary.',
    )).toBe('Could not copy contrast summary. Click inside the editor and try again.');
    expect(clipboardErrorMessage(new Error('That isn’t a HEX color. Use one like #1a2b3c.'), 'Could not copy color.')).toBe('That isn’t a HEX color. Use one like #1a2b3c.');
    expect(clipboardErrorMessage(new Error('private clipboard response 409'), 'Could not copy color.'))
      .not.toContain('private clipboard response');
    expect(clipboardErrorMessage('nope', 'Could not copy color.')).toBe('Could not copy color.');
  });

  it('falls back to a textarea copy when modern clipboard write is denied', async () => {
    const clipboard: TextClipboard = { writeText: vi.fn().mockRejectedValue(new Error('Write permission denied.')) };
    const textarea = {
      focus: vi.fn(),
      select: vi.fn(),
      setAttribute: vi.fn(),
      style: {},
      value: '',
    };
    const documentStub = {
      body: {
        appendChild: vi.fn(),
        removeChild: vi.fn(),
      },
      createElement: vi.fn(() => textarea),
      execCommand: vi.fn(() => true),
    };
    vi.stubGlobal('document', documentStub);

    await expect(copyTextToClipboard('#AABBCC', clipboard)).resolves.toBeUndefined();
    expect(clipboard.writeText).toHaveBeenCalledWith('#AABBCC');
    expect(documentStub.createElement).toHaveBeenCalledWith('textarea');
    expect(textarea.value).toBe('#AABBCC');
    expect(documentStub.execCommand).toHaveBeenCalledWith('copy');
    expect(documentStub.body.removeChild).toHaveBeenCalledWith(textarea);
  });

  it('returns focus to the element that had it after the textarea fallback copy', async () => {
    const clipboard: TextClipboard = { writeText: vi.fn().mockRejectedValue(new Error('Write permission denied.')) };
    const previous = { focus: vi.fn() };
    const textarea = { focus: vi.fn(), select: vi.fn(), setAttribute: vi.fn(), style: {}, value: '' };
    vi.stubGlobal('document', {
      activeElement: previous,
      body: { appendChild: vi.fn(), removeChild: vi.fn() },
      createElement: vi.fn(() => textarea),
      execCommand: vi.fn(() => true),
    });

    await copyTextToClipboard('#AABBCC', clipboard);

    expect(previous.focus).toHaveBeenCalledTimes(1);
  });

  it('rejects empty generic text before touching the clipboard', async () => {
    const clipboard: TextClipboard = { writeText: vi.fn().mockResolvedValue(undefined) };

    await expect(copyTextToClipboard('   ', clipboard)).rejects.toThrow(CLIPBOARD_COPY.empty);
    expect(clipboard.writeText).not.toHaveBeenCalled();
  });

  it('rejects invalid colors before touching the clipboard', async () => {
    const clipboard: TextClipboard = { writeText: vi.fn().mockResolvedValue(undefined) };

    await expect(copyHexColorToClipboard('not-a-color', clipboard)).rejects.toThrow('HEX color');
    expect(clipboard.writeText).not.toHaveBeenCalled();
  });

  it('rejects when text clipboard support is missing', async () => {
    await expect(copyHexColorToClipboard('#abc', null)).rejects.toThrow(CLIPBOARD_COPY.writeUnavailable);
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

    await expect(copyPaletteToClipboard([], clipboard)).rejects.toThrow(CLIPBOARD_COPY.invalidPalette);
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

    await expect(readPaletteFromClipboard(null)).rejects.toThrow(CLIPBOARD_COPY.readUnavailable);
    // CSS colours are read too, so the refusal names both forms with an example of each.
    await expect(readPaletteFromClipboard(clipboard)).rejects.toThrow(
      'No color found in the clipboard. Copy a HEX or CSS color such as #ff8000 or rgb(255, 128, 0).',
    );
    await expect(readHexColorFromClipboard({ readText: vi.fn().mockResolvedValue('orange') })).rejects.toThrow(/^No color found/);
  });

  it('reads every common CSS colour form as exactly that colour', () => {
    expect(parsePaletteClipboardText('rgb(255, 128, 0)')).toEqual(['#ff8000']);
    expect(parsePaletteClipboardText('rgb(10, 20, 30)')).toEqual(['#0a141e']);
    expect(parsePaletteClipboardText('rgb(255 128 0)')).toEqual(['#ff8000']);
    expect(parsePaletteClipboardText('rgba(0, 0, 255, 1)')).toEqual(['#0000ff']);
    expect(parsePaletteClipboardText('rgb(100% 50% 0% / 100%)')).toEqual(['#ff8000']);
    expect(parsePaletteClipboardText('hsl(120, 100%, 50%)')).toEqual(['#00ff00']);
    expect(parsePaletteClipboardText('hsl(240deg 100% 25%)')).toEqual(['#000080']);
    expect(parsePaletteClipboardText('#f80')).toEqual(['#ff8800']);
    expect(parsePaletteClipboardText('#FF8000FF')).toEqual(['#ff8000']);
    expect(parsePaletteClipboardText('abc')).toEqual(['#aabbcc']);
    expect(parsePaletteClipboardText('--add-bg: #ff0000;\n--bed-fg: rgb(0, 255, 128);')).toEqual(['#ff0000', '#00ff80']);
    expect(parsePaletteClipboardText('a: #111; b: rgb(255,255,255), hsl(0 100% 50%); 778899')).toEqual([
      '#111111',
      '#ffffff',
      '#ff0000',
      '#778899',
    ]);
  });

  it('never guesses a colour from words, numbers or property names', () => {
    expect(parsePaletteClipboardText('add bed facade')).toEqual([]);
    expect(parsePaletteClipboardText('Page 123 of 456')).toEqual([]);
    expect(parsePaletteClipboardText('bed: #000')).toEqual(['#000000']);
    expect(parsePaletteClipboardText('rgb(300, 0, 0)')).toEqual([]);
    expect(parsePaletteClipboardText('rgb(255, 128')).toEqual([]);
  });

  it('refuses translucent colours with a plain reason instead of making them opaque', async () => {
    expect(parsePaletteClipboardText('rgba(255, 0, 0, 0.5) #00ff0080 #ff000080')).toEqual([]);
    expect(parsePaletteClipboardText('rgba(255, 0, 0, 0.5), #123456')).toEqual(['#123456']);
    const clipboard: TextClipboardReader = { readText: vi.fn().mockResolvedValue('rgba(255, 0, 0, 0.5)') };
    await expect(readHexColorFromClipboard(clipboard)).rejects.toThrow(CLIPBOARD_COPY.translucentColor);
    expect(clipboardErrorMessage(new Error(CLIPBOARD_COPY.translucentColor), 'Could not paste HEX color.')).toBe(
      CLIPBOARD_COPY.translucentColor,
    );
  });

  it('pastes an rgb() colour to the active color', async () => {
    const clipboard: TextClipboardReader = { readText: vi.fn().mockResolvedValue('rgb(255, 128, 0)') };

    await expect(readHexColorFromClipboard(clipboard)).resolves.toBe('#ff8000');
  });
});
