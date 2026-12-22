import { describe, expect, it } from 'vitest';

import { LOCAL_MODEL_CACHE } from '@/ui/canvas/segmentation-lazy/objectSegmentationRuntime';

import { localModelFiles, MODEL_CACHE } from './models';

describe('local model files', () => {
  it('fills the cache the app reads', () => {
    expect(MODEL_CACHE).toBe(LOCAL_MODEL_CACHE);
  });

  it('takes every file from one named folder when it is set', () => {
    const files = localModelFiles({ GIMPSHOP_FILM_MODELS: '/models' }, '/home');
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) expect(file.file.startsWith('/models/')).toBe(true);
  });
});
