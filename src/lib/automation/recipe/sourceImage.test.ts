import { describe, expect, it } from 'vitest';

import {
  automationSourceImageFileFromDataUrl,
  automationSourceImageFileName,
  automationSourceImageMimeType,
} from './sourceImage';

const TINY_PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAAAXNSR0IArs4c6QAAAERlWElmTU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAAAaADAAQAAAABAAAAAQAAAAD5Ip3+AAAADElEQVQIHWOY2loPAANMAZrhlbjBAAAAAElFTkSuQmCC';

describe('automation source images', () => {
  it('detects supported data URL mime types', () => {
    expect(automationSourceImageMimeType(TINY_PNG_DATA_URL)).toBe('image/png');
    expect(() => automationSourceImageMimeType('data:text/plain;base64,bm9wZQ==')).toThrow('PNG, JPEG, or WebP');
  });

  it('sanitizes browser File names for source image handoff', () => {
    expect(automationSourceImageFileName({
      dataUrl: TINY_PNG_DATA_URL,
      name: 'client/source proof',
    }, 'image/png')).toBe('client-source proof.png');
    expect(automationSourceImageFileName({
      dataUrl: TINY_PNG_DATA_URL,
      name: 'already.webp',
    }, 'image/png')).toBe('already.webp');
  });

  it('creates a File from an embedded source image data URL', async () => {
    const file = await automationSourceImageFileFromDataUrl({
      dataUrl: TINY_PNG_DATA_URL,
      name: 'source.png',
    });

    expect(file).toBeInstanceOf(File);
    expect(file.name).toBe('source.png');
    expect(file.type).toBe('image/png');
    expect(file.size).toBeGreaterThan(0);
  });

  it('rejects malformed embedded source image bytes', async () => {
    await expect(automationSourceImageFileFromDataUrl({
      dataUrl: 'data:image/png;base64,this is not base64',
      name: 'broken.png',
    })).rejects.toThrow('could not be decoded');
  });
});
