import { describe, expect, it } from 'vitest';
import { formatGeneralImageCollateralFact, generalImageCollateralSentence, parseGeneralImageCollateralBoxes, type GeneralImageCollateralTier } from './collateralFacts';

const places = [
  { reason: 'changed area of 36 px outside the region the edit was allowed to touch', box: { x: 10, y: 20, width: 30, height: 40 } },
  { reason: 'whole-object mean shift 2.1 on person 1', box: { x: 0, y: 0, width: 1, height: 1 } },
  { reason: 'a new near-white blob appeared (36 px; 1 in all)', box: { x: 1180, y: 799, width: 20, height: 1 } },
];

describe('collateral facts', () => {
  it.each<GeneralImageCollateralTier>(['strong', 'evidence'])('round-trips N boxes through the %s sentence', tier => {
    for (let n = 0; n <= places.length; n++) {
      const sentence = formatGeneralImageCollateralFact(tier, places.slice(0, n));
      expect(generalImageCollateralSentence(`Received. ${sentence} Later text.`, tier)).toBe(sentence);
      expect(parseGeneralImageCollateralBoxes(`Received. ${sentence}`, tier)).toEqual(places.slice(0, n).map(place => place.box));
    }
  });
  it('keeps the tiers apart and pins the wording', () => {
    const strong = formatGeneralImageCollateralFact('strong', places.slice(0, 1)), evidence = formatGeneralImageCollateralFact('evidence', places.slice(2));
    expect(strong).toBe('Host collateral check flagged possible damage outside the requested change: changed area of 36 px outside the region the edit was allowed to touch at x 10-40, y 20-60. Compare source and candidate crops there before accepting.');
    expect(evidence).toBe('Host collateral evidence (weak signals for inspection, not proof of damage): a new near-white blob appeared (36 px; 1 in all) at x 1180-1200, y 799-800. Look at source and candidate crops there and judge each on sight.');
    expect(parseGeneralImageCollateralBoxes(evidence, 'strong')).toEqual([]); expect(parseGeneralImageCollateralBoxes(strong, 'evidence')).toEqual([]);
    expect(parseGeneralImageCollateralBoxes(strong.slice(0, -5), 'strong')).toEqual([]);
  });
});
