import { describe, expect, it } from 'vitest';

import { nextDistinctRegionSuggestionProposalIndex, nextRegionSuggestionProposalIndex, nextSuggestionLocalRegionId, regionSuggestionProposalMetrics, reviewedGoalCarryoverQuery, validRegionSuggestionQuery } from './regionSuggestionUiModel';

describe('regionSuggestionUiModel', () => {
  it('only permits visibly stable, bounded, exact query text', () => {
    expect(validRegionSuggestionQuery('remove the logo')).toBe(true);
    expect(validRegionSuggestionQuery('Remove all red logos\r\nor text\tfrom the background')).toBe(true);
    expect(validRegionSuggestionQuery(' remove the logo')).toBe(false);
    expect(validRegionSuggestionQuery('remove\nlogo\tfrom background')).toBe(true);
    expect(validRegionSuggestionQuery('\nremove logo')).toBe(false);
    expect(validRegionSuggestionQuery('remove logo\t')).toBe(false);
    expect(validRegionSuggestionQuery('remove\u0000logo')).toBe(false);
    expect(validRegionSuggestionQuery('remove\u000Blogo')).toBe(false);
    expect(validRegionSuggestionQuery('remove\u007Flogo')).toBe(false);
    expect(validRegionSuggestionQuery('remove\u200blogo')).toBe(false);
    expect(validRegionSuggestionQuery('remove\u202Elogo')).toBe(false);
    expect(validRegionSuggestionQuery('remove\u2028logo')).toBe(false);
    expect(validRegionSuggestionQuery('remove\u2029logo')).toBe(false);
    expect(validRegionSuggestionQuery('Ａ')).toBe(false);
    expect(validRegionSuggestionQuery('x'.repeat(513))).toBe(false);
  });

  it('allocates only an unused ordinary local-region ID', () => {
    expect(nextSuggestionLocalRegionId([{ id: 'region-1', leftBp: 0, topBp: 0, rightBp: 1, bottomBp: 1 }])).toBe('region-2');
    expect(nextSuggestionLocalRegionId(Array.from({ length: 8 }, (_, index) => ({ id: `region-${index + 1}`, leftBp: 0, topBp: 0, rightBp: 1, bottomBp: 1 })))).toBeNull();
  });

  it('carries only exact strict-treatment queries', () => {
    expect(reviewedGoalCarryoverQuery('Blur faces.', true)).toBe('Blur faces.');
    expect(reviewedGoalCarryoverQuery('Remove red logos\r\nor text\tfrom the background', true)).toBe('Remove red logos\r\nor text\tfrom the background');
    expect(reviewedGoalCarryoverQuery('Blur faces.', false)).toBeNull();
    expect(reviewedGoalCarryoverQuery(' Blur faces.', true)).toBeNull();
    expect(reviewedGoalCarryoverQuery('Blur faces.\u0000', true)).toBeNull();
    expect(reviewedGoalCarryoverQuery('x'.repeat(513), true)).toBeNull();
    expect(reviewedGoalCarryoverQuery('Ａ', true)).toBeNull();
  });

  it('formats only local proposal geometry and advances one unreviewed proposal at a time', () => {
    expect(regionSuggestionProposalMetrics({ leftBp: 0, topBp: 0, rightBp: 10_000, bottomBp: 10_000 }).areaPercent).toBe('100');
    expect(regionSuggestionProposalMetrics({ leftBp: 0, topBp: 0, rightBp: 5_000, bottomBp: 5_000 }).areaPercent).toBe('25');
    expect(regionSuggestionProposalMetrics({ leftBp: 1_000, topBp: 2_000, rightBp: 2_500, bottomBp: 4_000 })).toEqual({ xPercent: '10', yPercent: '20', widthPercent: '15', heightPercent: '20', areaPercent: '3' });
    expect(regionSuggestionProposalMetrics({ leftBp: 0, topBp: 0, rightBp: 1, bottomBp: 5_000 }).areaPercent).toBe('0.01');
    expect(nextRegionSuggestionProposalIndex(4, 0, new Set([0, 2]))).toBe(1);
    expect(nextRegionSuggestionProposalIndex(4, 1, new Set([0, 1, 2]))).toBe(3);
    expect(nextRegionSuggestionProposalIndex(3, 2, new Set([0, 1, 2]))).toBeNull();
    expect(nextRegionSuggestionProposalIndex(0, null, new Set())).toBeNull();
    expect(nextDistinctRegionSuggestionProposalIndex(3, 1, new Set([0, 2]))).toBeNull();
    expect(nextDistinctRegionSuggestionProposalIndex(3, 0, new Set([0]))).toBe(1);
  });
});
