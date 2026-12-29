import { expect, it } from 'vitest';

import { TextureRefusedError } from '@/engine/gl/textureRefusedError';

import { fileOpenFailure, openFailureReason } from './documentOpenFailure';

it('blames the graphics card, not the file, when the layers found no room there', () => {
  const refused = new TextureRefusedError('Incomplete.');
  expect(openFailureReason(refused, 'many-layers.psd')).toBe('too-large');
  expect(fileOpenFailure(refused, 'fallback', 'many-layers.psd')).toMatch(/graphics memory/);
});
