import { afterEach, describe, expect, it } from 'vitest';

import { WHOLE_LAYER_FILTER_PARAMS } from '@/lib/wholeLayerFilterParams';

import {
  forgetPhotoActionValues,
  rememberPhotoActionValues,
  rememberedPhotoActionValues,
  resolveInitialPhotoActionValues,
} from './photoActionSessionMemory';

afterEach(() => forgetPhotoActionValues());

describe('photo action session memory', () => {
  it('opens at the defaults before anything was applied', () => {
    expect(rememberedPhotoActionValues('surfaceBlur')).toBeNull();
    expect(resolveInitialPhotoActionValues('surfaceBlur', undefined)).toEqual(WHOLE_LAYER_FILTER_PARAMS.surfaceBlur.defaults);
  });

  it('keeps each filter\'s values apart', () => {
    rememberPhotoActionValues('surfaceBlur', { radius: 2, rangeSigma: 55 });
    rememberPhotoActionValues('adaptiveEqualize', { tiles: 4, clipLimit: 3 });
    expect(rememberedPhotoActionValues('surfaceBlur')).toEqual({ radius: 2, rangeSigma: 55 });
    expect(rememberedPhotoActionValues('adaptiveEqualize')).toEqual({ tiles: 4, clipLimit: 3 });
    expect(rememberedPhotoActionValues('dehazeImage')).toBeNull();
  });

  it('drops unknown keys and out-of-range values, and fills what is missing from the defaults', () => {
    rememberPhotoActionValues('surfaceBlur', { rangeSigma: 55, radius: 99, colors: 4 });
    expect(rememberedPhotoActionValues('surfaceBlur')).toEqual({ radius: 4, rangeSigma: 55 });
    rememberPhotoActionValues('pixelSortImage', { direction: 'diagonal', ascending: false, low: 10 });
    expect(rememberedPhotoActionValues('pixelSortImage')).toEqual({ ...WHOLE_LAYER_FILTER_PARAMS.pixelSortImage.defaults, ascending: false, low: 10 });
  });

  it('ignores a method that is not a whole-layer filter', () => {
    rememberPhotoActionValues('notAFilter', { radius: 3 });
    expect(rememberedPhotoActionValues('notAFilter')).toBeNull();
  });

  it('copies, so a later change to the applied object does not leak into memory', () => {
    const values = { radius: 2, rangeSigma: 55 };
    rememberPhotoActionValues('surfaceBlur', values);
    values.rangeSigma = 80;
    expect(rememberedPhotoActionValues('surfaceBlur')).toEqual({ radius: 2, rangeSigma: 55 });
  });
});
