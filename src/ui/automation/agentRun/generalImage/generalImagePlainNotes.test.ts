import { describe, expect, it } from 'vitest';
import { generalImagePlainNote, generalImageWhatToCheck } from './generalImagePlainNotes';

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

  it('leaves the panel\'s other plain notes in the critic\'s own words', () => {
    expect(generalImagePlainNote('Shift the logo 12px left; crop-2 needs inpainting.')).toBe('Shift the logo 12px left; crop-2 needs inpainting.');
  });
});
