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
    expect(clipboardErrorMessage(new Error('Color is not a valid HEX value.'), 'Could not copy color.')).toBe('Color is not a valid HEX value.');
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

    await expect(copyHexColorToClipboard('not-a-color', clipboard)).rejects.toThrow('valid HEX');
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
    await expect(readPaletteFromClipboard(clipboard)).rejects.toThrow('valid HEX');
  });
});
