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
  it('names areas and fills instead of crops and inpainting in a try label, and keeps it short', async () => {
    const { generalImagePlainShortLabel } = await import('./generalImagePlainNotes');
    expect(generalImagePlainShortLabel('crop-2 shows a 3px chromatic halo where inpainting met the table.')).toBe('Area 2 shows a thin coloured edge where fill met the table');
    const label = generalImagePlainShortLabel('Crop-1: the inpainting left a visible seam along the left edge of the mug handle, which reads as a smear at normal size; the rest is clean.');
    expect(label).not.toMatch(/crop|inpaint|px/i);
    expect(label!.length).toBeLessThanOrEqual(61);
  });

  it('says "thin" only for a pixel width before an edge word and keeps every other figure exact', async () => {
    const { generalImagePlainShortLabel } = await import('./generalImagePlainNotes');
    expect(generalImagePlainShortLabel('the 3px seam on crop-2 is visible')).toBe('The thin seam on area 2 is visible');
    expect(generalImagePlainShortLabel('Shift the logo 12px left')).toBe('Shift the logo 12 pixels left');
    expect(generalImagePlainShortLabel('widen by 40 px')).toBe('Widen by 40 pixels');
    expect(generalImagePlainShortLabel('edge is 0.5px soft')).toBe('Edge is 0.5 pixels soft');
    expect(generalImagePlainShortLabel('a 1px-wide line remains')).toBe('A thin line remains');
    expect(generalImagePlainShortLabel('inpainted region shows a halo')).toBe('Filled region shows a glow around the edge');
  });

  it('leaves the panel\'s other plain notes in the critic\'s own words', () => {
    expect(generalImagePlainNote('Shift the logo 12px left; crop-2 needs inpainting.')).toBe('Shift the logo 12px left; crop-2 needs inpainting.');
  });
});
