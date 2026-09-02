import { describe, expect, it } from 'vitest';
import { CREATIVE_STUDIO_V1, parseCreativeLayoutV1, type CreativeLayoutV1 } from '@/lib/automation/studio/contracts';
import { CREATIVE_STUDIO_SYSTEM_PRESETS_V1, CREATIVE_STUDIO_SYSTEM_PRESET_IDS_V1 } from '@/lib/automation/studio/presets';
import {
  CREATIVE_STUDIO_DISTINCTNESS_THRESHOLDS_V1,
  assessCreativeLayoutSetDistinctnessV1,
  measureCreativeLayoutDistanceV1,
} from './distinctness';
import {
  CRUMB_DECORATED,
  CRUMB_MATERIAL_PANEL,
  CRUMB_PLAIN,
  DISTINCTNESS_CORPUS_V1,
  DISTINCT_FULL_BLEED,
  DISTINCT_SPLIT_PANEL,
  FIXED_HERO_INSET_CARD,
  FIXED_HERO_NO_PANEL,
  FIXED_HERO_SIDE_COLUMN,
  HAIRLINE_PLAIN,
  HAIRLINE_RULED,
  HAIRLINE_RULED_TYPE_SLID,
  INERT_TOKEN_A,
  INERT_TOKEN_B,
  SHIPPED_EDITORIAL_HERO_V0,
  SHIPPED_MINIMAL_QUOTE_V0,
  layoutFixture,
} from './__fixtures__/distinctness/corpus';

const round = (value: number): number => Math.round(value * 1_000) / 1_000;
const entries = (...members: readonly (readonly [string, CreativeLayoutV1])[]) => members.map(([id, layout]) => ({ id, layout }));
const assess = (...members: readonly (readonly [string, CreativeLayoutV1])[]) => {
  const result = assessCreativeLayoutSetDistinctnessV1(entries(...members));
  if (!result) throw new Error('Expected a corpus assessment.');
  return result;
};

describe('Creative Studio layout distinctness — golden anchors', () => {
  it('reproduces the hand-derived per-axis distances for the shipped preset trio', () => {
    // Derived independently in the CS4 spec with exact algebra and reproduced
    // here by the implementation. Any refactor that moves one of these moves a
    // visible constant in a reviewed diff.
    const [hero, poster, quote] = CREATIVE_STUDIO_SYSTEM_PRESET_IDS_V1.map((id) => CREATIVE_STUDIO_SYSTEM_PRESETS_V1[id].layout) as [CreativeLayoutV1, CreativeLayoutV1, CreativeLayoutV1];
    const heroPoster = measureCreativeLayoutDistanceV1(hero, poster);
    expect([round(heroPoster.panelPlacement), round(heroPoster.imageFraming), round(heroPoster.typeZoning)]).toEqual([1, 0.38, 0.388]);
    expect(heroPoster.axesFired).toBe(3);

    // Post-re-skeleton: `minimal-quote` keeps the photograph full-bleed and
    // separates from the hero on panel placement and type zone. A2 is exactly
    // 0.000 between them, which is the point — this is the pair that proves a
    // locked hero photograph still admits an independent direction.
    const heroQuote = measureCreativeLayoutDistanceV1(hero, quote);
    expect([round(heroQuote.panelPlacement), round(heroQuote.imageFraming), round(heroQuote.typeZoning)]).toEqual([1, 0, 1]);
    expect(heroQuote.axes).toEqual({ panel: true, imageFraming: false, typeZoning: true });

    const posterQuote = measureCreativeLayoutDistanceV1(poster, quote);
    expect([round(posterQuote.panelPlacement), round(posterQuote.imageFraming), round(posterQuote.typeZoning)]).toEqual([0.833, 0.38, 0.834]);
    expect(posterQuote.axesFired).toBe(3);
  });

  it('records the pre-CS4a fallback trio as a measured failure, not a claim', () => {
    // The trio GIMPshop Web actually shipped. `minimal-quote` was
    // `editorial-hero` with the type slid down and the filter changed: same
    // role bag, byte-identical full-bleed image frame. One axis fired.
    const collapse = measureCreativeLayoutDistanceV1(SHIPPED_EDITORIAL_HERO_V0, SHIPPED_MINIMAL_QUOTE_V0);
    expect(collapse.axes.panel).toBe(false);
    expect(round(collapse.imageFraming)).toBe(0);
    expect(round(collapse.typeZoning)).toBe(0.879);
    expect(collapse.axesFired).toBe(1);
    expect(collapse.distinct).toBe(false);
    // Its look and palette differed wildly, and bought it nothing — which is
    // the entire reason A4 and A5 are reported but cannot confer distinctness.
    expect(collapse.look).toBe(1);
    expect(round(collapse.colourRole)).toBe(1);
  });

  it('passes the trio the milestone actually ships through its own gate', () => {
    const shipped = assess(...CREATIVE_STUDIO_SYSTEM_PRESET_IDS_V1.map((id) => [id, CREATIVE_STUDIO_SYSTEM_PRESETS_V1[id].layout] as const));
    expect(shipped.distinct).toBe(true);
    expect(shipped.reason).toBeNull();
    expect(shipped.distinctSubset).toHaveLength(3);
    // The fallback tier is not exempt from the standard it introduces.
    const shippedV0 = assess(['editorial-hero-v0', SHIPPED_EDITORIAL_HERO_V0], ['minimal-quote-v0', SHIPPED_MINIMAL_QUOTE_V0]);
    expect(shippedV0.distinct).toBe(false);
  });
});

describe('Creative Studio layout distinctness — corpus', () => {
  it.each(DISTINCTNESS_CORPUS_V1.map((set) => [set.name, set] as const))('classifies %s correctly', (_name, set) => {
    const result = assess(...set.members);
    expect(result.distinct).toBe(set.verdict === 'distinct');
    expect(result.distinctSubset).toHaveLength(set.expectedSubsetSize);
    expect(result.reason === null).toBe(set.verdict === 'distinct');
    if (set.verdict === 'collapsed') expect(result.collapsedPairs.length).toBeGreaterThan(0);
    else expect(result.collapsedPairs).toEqual([]);
  });

  it('keeps every corpus distance clear of its threshold by the margin guard', () => {
    // If this ever fails, the honest fix is a better fixture or a better metric,
    // never a nudged threshold — which is exactly what this guard makes visible.
    const { panelPlacement, imageFraming, typeZoning, margin } = CREATIVE_STUDIO_DISTINCTNESS_THRESHOLDS_V1;
    for (const set of DISTINCTNESS_CORPUS_V1) {
      for (const pair of assess(...set.members).pairs) {
        expect(Math.abs(pair.panelPlacement - panelPlacement), `${set.name} ${pair.left}/${pair.right} A1`).toBeGreaterThan(margin);
        expect(Math.abs(pair.imageFraming - imageFraming), `${set.name} ${pair.left}/${pair.right} A2`).toBeGreaterThan(margin);
        expect(Math.abs(pair.typeZoning - typeZoning), `${set.name} ${pair.left}/${pair.right} A3`).toBeGreaterThan(margin);
      }
    }
  });

  it('states the collapse in plain language and names how many survive', () => {
    const collapsed = assess(...DISTINCTNESS_CORPUS_V1.find((set) => set.name === 'scale-dial')!.members);
    expect(collapsed.reason).toBe('3 pairs of directions share the same panel placement, the same image framing and type in the same zone, so they are variations of one composition rather than independent directions. Only 1 of 3 directions is structurally independent, so the board is shown short rather than padded back to 3.');
    // The reason may only claim what is actually shared. This pair differs on
    // type by the maximum the metric can report, so a sentence asserting the
    // two "repeat one composition" would be a false statement in the product —
    // it names the two axes they do share and stops there.
    const typeMoved = assess(['hero-v0', SHIPPED_EDITORIAL_HERO_V0], ['quote-v0', SHIPPED_MINIMAL_QUOTE_V0]);
    expect(typeMoved.reason).toBe('One pair of directions shares the same panel placement and the same image framing, so they are variations of one composition rather than independent directions. Only 1 of 2 directions is structurally independent, so the board is shown short rather than padded back to 2.');
    expect(typeMoved.reason).not.toContain('type in the same zone');
  });
});

describe('Creative Studio layout distinctness — gaming vectors', () => {
  it('refuses three layouts that differ only by a few permille of geometry', () => {
    // The adversarial case: three "directions" separated by one and two
    // coordinate quanta — 10 and 20 permille, 0.1% and 0.2% of the canvas.
    // Three different digests, three different artifacts, one composition.
    const nudged = (offset: number): CreativeLayoutV1 => layoutFixture('editorial-contrast', [
      { role: 'image', x: 0, y: 0, width: 10_000, height: 10_000, preset: 'soft-photo' },
      { role: 'headline', x: 800 + offset, y: 6_000 + offset, width: 8_000, height: 1_500, textSource: 'brief-objective', emphasis: 'strong' },
      { role: 'body', x: 800 + offset, y: 8_000 + offset, width: 5_000, height: 700, textSource: 'brief-required-copy-1' },
      { role: 'treatment', x: 0, y: 0, width: 10_000, height: 10_000, preset: 'high-contrast' },
    ]);
    const result = assess(['nudge-0', nudged(0)], ['nudge-1', nudged(10)], ['nudge-2', nudged(20)]);
    expect(result.distinct).toBe(false);
    expect(result.distinctSubset).toHaveLength(1);
    // Not merely below the thresholds: an order of magnitude below them, so the
    // verdict does not depend on where inside the band the nudge happens to land.
    const { imageFraming, typeZoning } = CREATIVE_STUDIO_DISTINCTNESS_THRESHOLDS_V1;
    for (const pair of result.pairs) {
      expect(pair.axesFired).toBe(0);
      expect(pair.imageFraming).toBeLessThan(imageFraming / 10);
      expect(pair.typeZoning).toBeLessThan(typeZoning / 10);
    }
  });

  it('drops a decorative crumb at the materiality floor and admits a real panel', () => {
    // A 1%-area rectangle must not buy the panel axis...
    const crumb = measureCreativeLayoutDistanceV1(CRUMB_PLAIN, CRUMB_DECORATED);
    expect(crumb.axes.panel).toBe(false);
    expect(crumb.axesFired).toBe(0);
    expect(crumb.advisory).toBe(0);
    // ...while a 12%-area panel is a real compositional element and does.
    const panel = measureCreativeLayoutDistanceV1(CRUMB_PLAIN, CRUMB_MATERIAL_PANEL);
    expect(panel.axes.panel).toBe(true);
    expect(round(panel.inventory)).toBe(0.111);
    // One axis is still not two: adding a panel alone does not make a direction.
    expect(panel.distinct).toBe(false);
    expect(CRUMB_MATERIAL_PANEL.frames).toHaveLength(5);
  });

  it('drops a full-width hairline rule that clears the area floor exactly', () => {
    // 10 000 × 200 = 2 000 000 permille², exactly the area floor, in the shape
    // of a rule. An area-only floor admitted it, and it bought a second axis
    // over a byte-identical full-bleed photograph.
    const rule = HAIRLINE_RULED.frames.find((frame) => frame.role === 'shape')!;
    const { materialArea, materialMinEdge } = CREATIVE_STUDIO_DISTINCTNESS_THRESHOLDS_V1;
    expect(rule.width * rule.height).toBe(materialArea);
    expect(Math.min(rule.width, rule.height)).toBeLessThan(materialMinEdge);

    const ruled = measureCreativeLayoutDistanceV1(HAIRLINE_PLAIN, HAIRLINE_RULED);
    expect([ruled.panelPlacement, ruled.axesFired]).toEqual([0, 0]);
    // The vector in full: a hairline plus a type slide is still one composition.
    const bought = measureCreativeLayoutDistanceV1(HAIRLINE_PLAIN, HAIRLINE_RULED_TYPE_SLID);
    expect(bought.axes).toEqual({ panel: false, imageFraming: false, typeZoning: true });
    expect(bought.distinct).toBe(false);
  });

  it('measures where a panel sits, not merely that one exists', () => {
    // The inventory bit this axis replaced could not tell a bottom card from a
    // side column: both are "has a shape", so it scored them identical.
    const moved = measureCreativeLayoutDistanceV1(FIXED_HERO_INSET_CARD, FIXED_HERO_SIDE_COLUMN);
    expect(moved.inventory).toBe(0);
    expect(moved.axes.panel).toBe(true);
    expect(round(moved.panelPlacement)).toBe(0.833);
  });

  it('still admits three directions when the brief locks the photograph full-bleed', () => {
    // The 2-of-3 rule becomes a conjunction whenever a brief pins one axis, so
    // the honest question is whether the remaining two have room. Under a
    // byte-identical full-bleed image A2 is 0.000 forever, and panel geometry
    // plus type zone carry the board.
    const locked = assess(['no-panel', FIXED_HERO_NO_PANEL], ['inset-card', FIXED_HERO_INSET_CARD], ['side-column', FIXED_HERO_SIDE_COLUMN]);
    expect(locked.distinct).toBe(true);
    expect(locked.distinctSubset).toHaveLength(3);
    for (const pair of locked.pairs) {
      expect(pair.imageFraming, `${pair.left}/${pair.right}`).toBe(0);
      expect(pair.axes.panel && pair.axes.typeZoning, `${pair.left}/${pair.right}`).toBe(true);
    }
    // And the type study it is contrasted with still collapses: moving only the
    // type over one fixed photograph is one composition, however far it moves.
    const typeOnly = assess(['hero-v0', SHIPPED_EDITORIAL_HERO_V0], ['quote-v0', SHIPPED_MINIMAL_QUOTE_V0]);
    expect(typeOnly.distinct).toBe(false);
  });

  it('scores exactly zero on every axis for render-inert token changes', () => {
    // `preset` reaches pixels nowhere and `emphasis` reaches them only through
    // `=== 'strong'`. If either ever becomes an axis, this test fails first.
    const inert = measureCreativeLayoutDistanceV1(INERT_TOKEN_A, INERT_TOKEN_B);
    expect([inert.inventory, inert.panelPlacement, inert.imageFraming, inert.typeZoning, inert.colourRole, inert.look, inert.advisory]).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(inert.axesFired).toBe(0);
    expect(INERT_TOKEN_A.frames.map((frame) => frame.preset)).not.toEqual(INERT_TOKEN_B.frames.map((frame) => frame.preset));
  });

  it('never lets palette or look confer distinctness on their own', () => {
    const recolour = (palette: 'brand-primary' | 'neutral-dark', look: CreativeLayoutV1['look']): CreativeLayoutV1 => layoutFixture(look, [
      { role: 'image', x: 0, y: 0, width: 10_000, height: 10_000, preset: 'soft-photo' },
      { role: 'headline', x: 800, y: 700, width: 8_400, height: 1_500, textSource: 'brief-objective', palette, emphasis: 'strong' },
      { role: 'body', x: 800, y: 2_400, width: 5_600, height: 700, textSource: 'brief-required-copy-1', palette },
      { role: 'treatment', x: 0, y: 0, width: 10_000, height: 10_000, preset: 'high-contrast' },
    ]);
    const dialled = measureCreativeLayoutDistanceV1(recolour('brand-primary', 'editorial-contrast'), recolour('neutral-dark', 'quiet-monochrome'));
    // Both non-conferring axes are at their maximum...
    expect(dialled.colourRole).toBe(1);
    expect(dialled.look).toBe(1);
    // ...and the pair is still one composition.
    expect(dialled.axesFired).toBe(0);
    expect(dialled.distinct).toBe(false);
    // The advisory scalar sees the change; the gate does not. That separation
    // is the point, so assert it rather than leaving it to the reader.
    expect(dialled.advisory).toBeGreaterThan(0);
  });
});

describe('Creative Studio layout distinctness — invariants', () => {
  it('is symmetric on every axis and zero against itself', () => {
    const forward = measureCreativeLayoutDistanceV1(DISTINCT_FULL_BLEED, DISTINCT_SPLIT_PANEL);
    const backward = measureCreativeLayoutDistanceV1(DISTINCT_SPLIT_PANEL, DISTINCT_FULL_BLEED);
    expect(backward).toEqual(forward);
    for (const layout of [DISTINCT_FULL_BLEED, DISTINCT_SPLIT_PANEL, CRUMB_MATERIAL_PANEL]) {
      const self = measureCreativeLayoutDistanceV1(layout, layout);
      expect([self.inventory, self.panelPlacement, self.imageFraming, self.typeZoning, self.colourRole, self.look]).toEqual([0, 0, 0, 0, 0, 0]);
      expect(self.distinct).toBe(false);
    }
  });

  it('collapses a triple of identical layouts down to one survivor', () => {
    const identical = assess(['a', DISTINCT_FULL_BLEED], ['b', DISTINCT_FULL_BLEED], ['c', DISTINCT_FULL_BLEED]);
    expect(identical.distinct).toBe(false);
    expect(identical.distinctSubset).toEqual(['a']);
    expect(identical.collapsedPairs).toEqual([['a', 'b'], ['a', 'c'], ['b', 'c']]);
  });

  it('returns the same verdict, pairs, and clique under any input permutation', () => {
    // One collapsed pair inside a set of three, so the clique is a genuine
    // proper subset and a permutation could actually change the answer.
    const members = [['alpha', DISTINCT_FULL_BLEED], ['beta', DISTINCT_SPLIT_PANEL], ['gamma', CRUMB_DECORATED]] as const;
    const baseline = assess(...members);
    expect(baseline.distinct).toBe(false);
    // `alpha` and `gamma` are the same composition, so the two surviving cliques
    // tie on size and on summed advisory. The lexicographic tie-break decides,
    // and pinning it here is what makes "deterministic" a checked claim.
    expect(baseline.distinctSubset).toEqual(['alpha', 'beta']);
    const permutations = [[0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]] as const;
    for (const order of permutations) expect(assess(...order.map((index) => members[index]!))).toEqual(baseline);
  });

  it('cannot see frame order, because the grammar makes it canonical', () => {
    // Frame-order invariance is not a tolerance in the metric: the parser pins
    // the canonical stacking order, so a permuted frame list is not a layout at
    // all and the metric can never receive one.
    const canonical = [
      { role: 'image', x: 0, y: 0, width: 10_000, height: 10_000, textSource: 'none', palette: 'neutral-light', emphasis: 'normal', preset: 'soft-photo', fit: 'cover', shape: null },
      { role: 'headline', x: 800, y: 700, width: 8_400, height: 1_500, textSource: 'brief-objective', palette: 'neutral-light', emphasis: 'strong', preset: 'editorial', fit: null, shape: null },
      { role: 'body', x: 800, y: 2_400, width: 5_600, height: 700, textSource: 'brief-required-copy-1', palette: 'neutral-light', emphasis: 'normal', preset: 'editorial', fit: null, shape: null },
      { role: 'treatment', x: 0, y: 0, width: 10_000, height: 10_000, textSource: 'none', palette: 'neutral-light', emphasis: 'normal', preset: 'high-contrast', fit: null, shape: null },
    ];
    expect(parseCreativeLayoutV1({ version: CREATIVE_STUDIO_V1, kind: 'creative-layout', look: 'editorial-contrast', frames: canonical })).not.toBeNull();
    expect(parseCreativeLayoutV1({ version: CREATIVE_STUDIO_V1, kind: 'creative-layout', look: 'editorial-contrast', frames: [canonical[1]!, canonical[0]!, canonical[2]!, canonical[3]!] })).toBeNull();
  });

  it('refuses an unusable entry list rather than guessing', () => {
    expect(assessCreativeLayoutSetDistinctnessV1([])).toBeNull();
    expect(assessCreativeLayoutSetDistinctnessV1(entries(['dup', DISTINCT_FULL_BLEED], ['dup', DISTINCT_SPLIT_PANEL]))).toBeNull();
    expect(assessCreativeLayoutSetDistinctnessV1(entries(['', DISTINCT_FULL_BLEED]))).toBeNull();
    expect(assessCreativeLayoutSetDistinctnessV1(Array.from({ length: 9 }, (_value, index) => ({ id: `id-${index}`, layout: DISTINCT_FULL_BLEED })))).toBeNull();
    // A single layout is a legal, trivially distinct set.
    expect(assess(['solo', DISTINCT_FULL_BLEED]).distinct).toBe(true);
  });

  it('returns null for a malformed layout instead of throwing past its own contract', () => {
    // The compiler only ever hands this parser output, but the export is
    // general-purpose and documents a `null` return. A `null` frame inside an
    // array used to reach the geometry and throw a TypeError.
    const holed = { look: 'editorial-contrast', frames: [null] } as unknown as CreativeLayoutV1;
    expect(assessCreativeLayoutSetDistinctnessV1([{ id: 'a', layout: DISTINCT_FULL_BLEED }, { id: 'b', layout: holed }])).toBeNull();
    for (const layout of [null, undefined, 42, 'layout', { look: 'editorial-contrast' }, { look: 7, frames: [] }, { look: 'x', frames: [{ role: 'image', x: Number.NaN, y: 0, width: 10, height: 10, palette: 'neutral-light' }] }]) {
      expect(assessCreativeLayoutSetDistinctnessV1([{ id: 'a', layout: layout as unknown as CreativeLayoutV1 }]), String(JSON.stringify(layout))).toBeNull();
    }
  });
});
