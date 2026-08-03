import { describe, expect, it } from 'vitest';

import {
  automationSourceImageFileFromDataUrl,
  automationSourceImageFileName,
  automationSourceImageMimeType,
} from './sourceImage';

const TINY_PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAAAXNSR0IArs4c6QAAAERlWElmTU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAAAaADAAQAAAABAAAAAQAAAAD5Ip3+AAAADElEQVQIHWOY2loPAANMAZrhlbjBAAAAAElFTkSuQmCC';
const TINY_JPEG_DATA_URL = 'data:image/jpeg;base64,/9j/AA==';
const TINY_WEBP_DATA_URL = 'data:image/webp;base64,UklGRgAAAABXRUJQ';

describe('automation source images', () => {
  it('detects supported data URL mime types', () => {
    expect(automationSourceImageMimeType(TINY_PNG_DATA_URL)).toBe('image/png');
    expect(automationSourceImageMimeType('data:image/JPEG;base64,/9j/AA==')).toBe('image/jpeg');
    expect(automationSourceImageMimeType('data:image/WEBP;base64,UklGRgAAAABXRUJQ')).toBe('image/webp');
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
    expect(automationSourceImageFileName({ dataUrl: TINY_WEBP_DATA_URL }, 'image/webp')).toBe('OpenAI source image.webp');
    expect(automationSourceImageFileName({ dataUrl: TINY_JPEG_DATA_URL, name: '   ' }, 'image/jpeg')).toBe('OpenAI source image.jpg');
    expect(automationSourceImageFileName({ dataUrl: TINY_JPEG_DATA_URL, name: 'portrait.JPG' }, 'image/jpeg')).toBe('portrait.JPG');

    const originalSlice = Object.getOwnPropertyDescriptor(String.prototype, 'slice');
    if (!originalSlice || !('value' in originalSlice) || typeof originalSlice.value !== 'function') {
      throw new Error('String.prototype.slice descriptor unavailable.');
    }
    try {
      Object.defineProperty(String.prototype, 'slice', { configurable: true, value: () => '' });
      expect(automationSourceImageFileName({ dataUrl: TINY_PNG_DATA_URL, name: 'forced fallback' }, 'image/png'))
        .toBe('OpenAI source image.png');
    } finally {
      Object.defineProperty(String.prototype, 'slice', originalSlice);
    }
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

    const jpeg = await automationSourceImageFileFromDataUrl({ dataUrl: TINY_JPEG_DATA_URL });
    expect(jpeg.type).toBe('image/jpeg');
    expect(jpeg.name).toBe('OpenAI source image.jpg');

    const webp = await automationSourceImageFileFromDataUrl({ dataUrl: TINY_WEBP_DATA_URL, name: 'preview' });
    expect(webp.type).toBe('image/webp');
    expect(webp.name).toBe('preview.webp');

    const spaced = await automationSourceImageFileFromDataUrl({
      dataUrl: TINY_PNG_DATA_URL.replace('iVBORw0KGgo', 'iVBORw0K\nGgo'),
      name: 'spaced',
    });
    expect(spaced.type).toBe('image/png');

    const originalBlobType = Object.getOwnPropertyDescriptor(Blob.prototype, 'type');
    try {
      Object.defineProperty(Blob.prototype, 'type', { configurable: true, get: () => '' });
      const fallbackType = await automationSourceImageFileFromDataUrl({ dataUrl: TINY_PNG_DATA_URL, name: 'fallback-type' });
      expect(fallbackType.name).toBe('fallback-type.png');
    } finally {
      if (originalBlobType) Object.defineProperty(Blob.prototype, 'type', originalBlobType);
    }
  });

  it('rejects malformed embedded source image bytes', async () => {
    await expect(automationSourceImageFileFromDataUrl({
      dataUrl: 'data:image/png;base64,this is not base64',
      name: 'broken.png',
    })).rejects.toThrow('could not be decoded');
    await expect(automationSourceImageFileFromDataUrl({
      dataUrl: 'data:image/jpeg;base64,/wAA',
      name: 'wrong-signature.jpg',
    })).rejects.toThrow('could not be decoded');
    await expect(automationSourceImageFileFromDataUrl({
      dataUrl: 'data:image/webp;base64,UklGRgAAAABXU0FZ',
      name: 'wrong-signature.webp',
    })).rejects.toThrow('could not be decoded');
    await expect(automationSourceImageFileFromDataUrl({
      dataUrl: 'data:image/png;base64,$$$',
      name: 'invalid-base64.png',
    })).rejects.toThrow('could not be decoded');
    await expect(automationSourceImageFileFromDataUrl({
      dataUrl: 'data:image/png;base64,',
      name: 'empty-base64.png',
    })).rejects.toThrow('could not be decoded');

    const originalIndexOf = Object.getOwnPropertyDescriptor(String.prototype, 'indexOf');
    if (!originalIndexOf || !('value' in originalIndexOf) || typeof originalIndexOf.value !== 'function') {
      throw new Error('String.prototype.indexOf descriptor unavailable.');
    }
    try {
      Object.defineProperty(String.prototype, 'indexOf', {
        configurable: true,
        value: function (this: string, search: string, position?: number) {
          return search === ',' ? -1 : originalIndexOf.value.call(this, search, position);
        },
      });
      await expect(automationSourceImageFileFromDataUrl({ dataUrl: TINY_PNG_DATA_URL, name: 'missing-comma.png' }))
        .rejects.toThrow('could not be decoded');
    } finally {
      Object.defineProperty(String.prototype, 'indexOf', originalIndexOf);
    }

    const originalLowerCase = Object.getOwnPropertyDescriptor(String.prototype, 'toLowerCase');
    if (!originalLowerCase || !('value' in originalLowerCase) || typeof originalLowerCase.value !== 'function') {
      throw new Error('String.prototype.toLowerCase descriptor unavailable.');
    }
    try {
      Object.defineProperty(String.prototype, 'toLowerCase', {
        configurable: true,
        value: function (this: string) {
          const normalized = originalLowerCase.value.call(this);
          return normalized === 'image/png' ? 'image/unsupported' : normalized;
        },
      });
      await expect(automationSourceImageFileFromDataUrl({ dataUrl: TINY_PNG_DATA_URL, name: 'unsupported-mime.png' }))
        .rejects.toThrow('could not be decoded');
    } finally {
      Object.defineProperty(String.prototype, 'toLowerCase', originalLowerCase);
    }
  });
});
