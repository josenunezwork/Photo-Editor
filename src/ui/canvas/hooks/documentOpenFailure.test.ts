import { expect, it } from 'vitest';

import { TextureRefusedError } from '@/engine/gl/textureRefusedError';

import { decodeOrExplain, fileOpenFailure, openFailureReason } from './documentOpenFailure';

it('blames the graphics card, not the file, when the layers found no room there', () => {
  const refused = new TextureRefusedError('Incomplete.');
  expect(openFailureReason(refused, 'many-layers.psd')).toBe('too-large');
  expect(fileOpenFailure(refused, 'fallback', 'many-layers.psd')).toMatch(/graphics memory/);
});

it('hands on what the graphics card refused, so that the open can make room and try again', async () => {
  const refused = new TextureRefusedError('No room.');
  await expect(decodeOrExplain(new File(['x'], 'mug.jpg'), () => Promise.reject(refused))).rejects.toBe(refused);
});
