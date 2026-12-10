import { describe, expect, it } from 'vitest';
import { generalImagePlainNote, generalImageWhatToCheck } from './generalImagePlainNotes';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as COPY } from './generalImageCanvasResultCopy';

it('says a missing scene part plainly, with the next step', () => {
  expect(generalImagePlainNote('No grounded part matched "price tag".')).toBe(COPY.notFoundInPhoto('price tag'));
});

it('leaves measurement bookkeeping out of the panel', () => {
  expect(generalImagePlainNote('Small person region checked without erosion using overall relative colour shift.')).toBeNull();
  expect(generalImagePlainNote('  ')).toBeNull();
});

it('keeps ordinary advice, including product words that sound technical', () => {
  expect(generalImagePlainNote('Check the matte finish on the lid.')).toBe('Check the matte finish on the lid.');
});

it('lists at most two distinct things to check', () => {
  expect(generalImageWhatToCheck(['Check the edges.', 'Check the edges.', 'Small person region checked without erosion using overall relative colour shift.', 'Check the label.', 'Check the shadow.']))
    .toEqual(['Check the edges.', 'Check the label.']);
});

describe('critic sentences in plain words', () => {
  it('names areas and fills instead of crops and inpainting, and keeps a short label short', async () => {
    const { generalImagePlainNote, generalImagePlainShortLabel } = await import('./generalImagePlainNotes');
    expect(generalImagePlainNote('crop-2 shows a 3px chromatic halo where inpainting met the table.')).toBe('Area 2 shows a thin coloured edge where fill met the table.');
    const label = generalImagePlainShortLabel('Crop-1: the inpainting left a visible seam along the left edge of the mug handle, which reads as a smear at normal size; the rest is clean.');
    expect(label).not.toMatch(/crop|inpaint|px/i);
    expect(label!.length).toBeLessThanOrEqual(61);
  });
});
