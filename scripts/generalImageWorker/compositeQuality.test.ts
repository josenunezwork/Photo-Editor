import { describe, expect, it } from 'vitest';
import { parseGeneralImageCollateralBoxes } from '@/lib/automation/generalImage/collateralFacts';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  blendCompositeRepairNearPeople,
  COMPOSITE_COLOR_CAST_DELTA_E00_THRESHOLD,
  COMPOSITE_HARD_SHADOW_SHARPNESS_THRESHOLD,
  compositeContactSubject,
  compositeQualitySummary,
  inspectCompositeQuality,
  inspectCompositeQualityWithMetrics,
  requestsAddedContactShadow,
} from './compositeQuality';

const width = 220, height = 180;
const base = (x: number) => 130 - Math.floor(x / 9);

function scene() {
  const subject = new Uint8Array(width * height);
  const person = new Uint8Array(width * height);
  const source = new Uint8Array(width * height * 4);
  const candidate = new Uint8Array(source.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = y * width + x;
    const product = x >= 20 && x < 158 && y >= 20 && y <= base(x);
    const trousers = x >= 176 && x < 193 && y >= 63 && y < 155;
    subject[p] = product ? 255 : 0;
    person[p] = trousers ? 255 : 0;
    const v = product ? 70 : trousers ? 48 : 170;
    const d = y - base(x);
    const edited = product ? v + 15 : !trousers && x >= 20 && x < 158 && d > 0 ? Math.round(v - 34 * Math.exp(-d / 11)) : v;
    source.set([v, v, v, 193], p * 4);
    candidate.set([edited, edited, edited, 193], p * 4);
  }
  return { frame: { width, height, source, candidate }, subject, person };
}

describe('composite inspection', () => {
  it('checks for a new contact shadow only when the directions call for one', () => {
    const goal = 'Make the blue lockers feel grounded on the warehouse floor. Add a subtle contact shadow and match the room lighting without changing anything else.';
    expect(requestsAddedContactShadow(goal, [])).toBe(true);
    expect(requestsAddedContactShadow(goal, ['Without adding a contact shadow, match the room lighting.'])).toBe(false);
    expect(requestsAddedContactShadow('Match the room lighting without adding a contact shadow.', [])).toBe(false);
    expect(requestsAddedContactShadow('Match the room lighting.', [])).toBe(false);
  });

  it('points the critic to the floor when a requested contact shadow is absent from an otherwise relit photo', () => {
    const { frame, subject, person } = scene();
    const inspect = () => inspectCompositeQuality(frame, subject, [person], { expectAddedContactShadow: true });
    expect(inspect()).toEqual([]);
    for (let i = 0; i < subject.length; i++) {
      if (!subject[i]) frame.candidate.set(frame.source.subarray(i * 4, i * 4 + 4), i * 4);
    }
    expect(inspect()).toContainEqual(expect.objectContaining({
      kind: 'base-seam', reason: 'no visible added contact shadow on the floor below the subject',
      box: expect.objectContaining({ x: expect.any(Number), y: expect.any(Number) }),
    }));
    expect(inspectCompositeQuality(frame, subject, [person])).toEqual([]);
    const srcPixels = encodeGeneralImagePixels(width, height, frame.source)!;
    const candidatePixels = encodeGeneralImagePixels(width, height, frame.candidate)!;
    const summary = compositeQualitySummary('Relit the lockers.', srcPixels, candidatePixels, subject, [person], { expectAddedContactShadow: true });
    expect(summary).toContain('no visible added contact shadow');
    expect(parseGeneralImageCollateralBoxes(summary, 'composite')).toHaveLength(1);
  });

  it('finds the cabinet seam even when the comparison target also covers the floor', () => {
    const { frame, subject, person } = scene();
    const source = encodeGeneralImagePixels(width, height, frame.source)!;
    const union = subject.slice();
    union.fill(255, 110 * width);
    expect(compositeContactSubject(source, [{ id: 'combined', mask: union }, { id: 'cabinet', mask: subject }], [person]))
      .toBe('cabinet');
  });

  it('finds a gap in an otherwise continuous diagonal contact shadow', () => {
    const { frame, subject, person } = scene();
    expect(inspectCompositeQuality(frame, subject, [person])).toEqual([]);
    for (let x = 75; x < 103; x++) for (let y = base(x) + 1; y < base(x) + 15; y++) {
      const p = (y * width + x) * 4;
      frame.candidate.set(frame.source.subarray(p, p + 4), p);
    }
    const finding = inspectCompositeQuality(frame, subject, [person]).find(item => item.kind === 'base-seam');
    expect(finding).toMatchObject({ box: { x: expect.any(Number), y: expect.any(Number) } });
    expect(finding!.box.x).toBeGreaterThan(60);
    expect(finding!.box.x).toBeLessThan(103);
  });

  it('locates inconsistent relighting on one panel and accepts a smooth gradient', () => {
    const { frame, subject, person } = scene();
    for (let y = 55; y < 73; y++) for (let x = 88; x < 105; x++) frame.candidate.set([70, 70, 70], (y * width + x) * 4);
    const finding = inspectCompositeQuality(frame, subject, [person]).find(item => item.kind === 'panel-blotch');
    expect(finding?.strength).toBeGreaterThan(10);
    expect(finding?.box).toMatchObject({ x: expect.any(Number), y: expect.any(Number) });
    const srcPixels = encodeGeneralImagePixels(width, height, frame.source)!;
    const candidatePixels = encodeGeneralImagePixels(width, height, frame.candidate)!;
    expect(parseGeneralImageCollateralBoxes(compositeQualitySummary('Relit the panel.', srcPixels, candidatePixels, subject, [person]), 'composite')).toContainEqual(finding?.box);
    for (let p = 0; p < subject.length; p++) {
      if (!subject[p]) continue;
      const value = 75 + Math.round((p % width) / 10);
      frame.candidate.set([value, value, value], p * 4);
    }
    expect(inspectCompositeQuality(frame, subject, [person]).some(item => item.kind === 'panel-blotch')).toBe(false);
  });

  it('recognizes an untreated patch at the outer edge of the same panel', () => {
    const { frame, subject, person } = scene();
    for (let y = 56; y < 78; y++) for (let x = 145; x < 158; x++) {
      const p = y * width + x;
      subject[p] = 0;
      frame.candidate.set([70, 70, 70], p * 4);
    }
    const finding = inspectCompositeQuality(frame, subject, [person]).find(item => item.kind === 'panel-blotch');
    expect(finding?.strength).toBeGreaterThan(10);
    expect(finding!.box.x).toBeGreaterThan(120);
  });

  it('detects a new pale cuff rim even with every person pixel intact and blends it into the surrounding floor', () => {
    const { frame, person } = scene();
    const mask = new Uint8Array(frame.source.length);
    for (let y = 159; y < height; y++) for (let x = 161; x < 204; x++) {
      const p = (y * width + x) * 4;
      frame.candidate.set([111, 111, 111, 193], p);
      mask[p + 3] = 255;
    }
    const finding = inspectCompositeQuality(frame, null, [person])[0];
    expect(finding).toMatchObject({ kind: 'person-halo' });
    expect(finding!.box.y).toBeGreaterThan(145);
    const pixels = (rgba: Uint8Array) => encodeGeneralImagePixels(width, height, rgba)!;
    const output = decodeGeneralImagePixels(blendCompositeRepairNearPeople(pixels(frame.source), pixels(frame.candidate), pixels(mask), [person]))!;
    expect(inspectCompositeQuality({ ...frame, candidate: output }, null, [person])).toEqual([]);
    for (let i = 0; i < person.length; i++) {
      const p = i * 4;
      expect(output[p + 3]).toBe(frame.source[p + 3]);
      if (!mask[p + 3] || person[i]) expect(output[p]).toBe(frame.candidate[p]);
    }
    expect(output[(177 * width + 180) * 4]).toBe(111);
  });

  it('flags hard dark shadow edges with k_dark_sharpness >= 8.0 while passing soft linear-light shadows', () => {
    const { frame, subject, person } = scene();
    const softCheck = inspectCompositeQualityWithMetrics(frame, subject, [person], { expectAddedContactShadow: true });
    expect(softCheck.findings).toEqual([]);
    expect(softCheck.metrics.reached).toBe(1);
    expect(softCheck.metrics.kDarkSharpness).toBeLessThan(COMPOSITE_HARD_SHADOW_SHARPNESS_THRESHOLD);

    // Paint a hard 3 px black outline along the floor below the subject base.
    for (let x = 25; x < 150; x++) {
      for (let d = 1; d <= 3; d++) {
        const y = base(x) + d;
        frame.candidate.set([18, 18, 18, 193], (y * width + x) * 4);
      }
      for (let d = 4; d <= 20 && base(x) + d < height; d++) {
        const p = ((base(x) + d) * width + x) * 4;
        frame.candidate.set(frame.source.subarray(p, p + 4), p);
      }
    }
    const hardCheck = inspectCompositeQualityWithMetrics(frame, subject, [person], { expectAddedContactShadow: true });
    expect(hardCheck.metrics.kDarkSharpness).toBeGreaterThanOrEqual(COMPOSITE_HARD_SHADOW_SHARPNESS_THRESHOLD);
    expect(hardCheck.findings).toContainEqual(expect.objectContaining({ kind: 'shadow-edge' }));
    expect(hardCheck.metrics.triggered).toBeGreaterThan(0);
  });

  it('flags floor shadow colour casts exceeding 4.5 ΔE00 while accepting subtle natural ambient tints', () => {
    const { frame, subject, person } = scene();
    // Apply a subtle natural cool ambient tint (< 2.0 ΔE00) in the floor shadow.
    for (let x = 20; x < 158; x++) {
      for (let d = 1; d <= 16 && base(x) + d < height; d++) {
        const p = ((base(x) + d) * width + x) * 4;
        const v = frame.candidate[p]!;
        frame.candidate.set([Math.max(0, v - 1), v, Math.min(255, v + 2), 193], p);
      }
    }
    const natural = inspectCompositeQualityWithMetrics(frame, subject, [person], { expectAddedContactShadow: true });
    expect(natural.metrics.shadowColorCastDeltaE00).toBeLessThan(COMPOSITE_COLOR_CAST_DELTA_E00_THRESHOLD);
    expect(natural.findings.some(item => item.kind === 'color-cast')).toBe(false);

    // Inject an unnatural strong green colour cast (> 4.5 ΔE00) into the shadow band.
    for (let x = 20; x < 158; x++) {
      for (let d = 1; d <= 16 && base(x) + d < height; d++) {
        const p = ((base(x) + d) * width + x) * 4;
        const v = frame.candidate[p]!;
        frame.candidate.set([Math.max(0, v - 22), Math.min(255, v + 18), Math.max(0, v - 22), 193], p);
      }
    }
    const cast = inspectCompositeQualityWithMetrics(frame, subject, [person], { expectAddedContactShadow: true });
    expect(cast.metrics.shadowColorCastDeltaE00).toBeGreaterThan(COMPOSITE_COLOR_CAST_DELTA_E00_THRESHOLD);
    expect(cast.findings).toContainEqual(expect.objectContaining({ kind: 'color-cast' }));
  });

  it('accepts subtle photographed contact creases on clipped pure-white sweeps while still catching unshadowed pastes', () => {
    const subject = new Uint8Array(width * height);
    const source = new Uint8Array(width * height * 4).fill(255);
    const candidate = new Uint8Array(source.length).fill(255);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const p = y * width + x;
      if (x >= 30 && x < 180 && y >= 25 && y <= 125) {
        subject[p] = 255;
        source.set([70, 75, 85, 255], p * 4);
        candidate.set([70, 75, 85, 255], p * 4);
      }
    }
    // Unshadowed paste on clipped white must be caught.
    const unshadowed = inspectCompositeQualityWithMetrics({ width, height, source, candidate }, subject, [], { expectAddedContactShadow: true });
    expect(unshadowed.findings).toContainEqual(expect.objectContaining({
      kind: 'base-seam', reason: 'no visible added contact shadow on the floor below the subject',
    }));

    // Subtle 2-3 sRGB photographed contact crease below the base on a clipped white sweep must pass.
    for (let x = 35; x < 175; x++) {
      for (let d = 1; d <= 3; d++) {
        const v = 255 - (4 - d);
        candidate.set([v, v, v, 255], ((125 + d) * width + x) * 4);
      }
    }
    const subtleReal = inspectCompositeQualityWithMetrics({ width, height, source, candidate }, subject, [], { expectAddedContactShadow: true });
    expect(subtleReal.findings).toEqual([]);
    expect(subtleReal.metrics.reached).toBe(1);
    expect(unshadowed.metrics.triggered).toBeGreaterThan(0);
  });

  it('accepts a naturally side-lit directional shadow tapering off one side of the base', () => {
    const { frame, subject, person } = scene();
    for (let x = 20; x < 158; x++) {
      // Smooth directional shadow strong on the right and tapering cleanly to 0 on the lit left side.
      const weight = Math.max(0, Math.min(1, (x - 45) / 55));
      for (let y = base(x) + 1; y < height; y++) {
        const p = y * width + x;
        if (person[p]) continue;
        const d = y - base(x);
        const v = Math.round(170 - 34 * weight * Math.exp(-d / 11));
        frame.candidate.set([v, v, v, 193], p * 4);
      }
    }
    const findings = inspectCompositeQuality(frame, subject, [person], { expectAddedContactShadow: true });
    expect(findings).toEqual([]);
  });

  it('uses weak, continuous attenuation on an unclipped sweep without accepting a flat or speckled floor', () => {
    const { frame, subject, person } = scene();
    for (let i = 0; i < subject.length; i++) {
      const value = subject[i] ? 165 : 174;
      frame.source.fill(value, i * 4, i * 4 + 3);
    }
    frame.candidate.set(frame.source);
    const inspect = () => inspectCompositeQualityWithMetrics(frame, subject, [person], { expectAddedContactShadow: true });
    const missing = () => inspect().findings.some(finding => finding.kind === 'base-seam');
    expect(missing()).toBe(true);
    for (let x = 20; x < 158; x += 12) {
      const offset = ((base(x) + 1) * width + x) * 4;
      frame.candidate.fill(173, offset, offset + 3);
    }
    expect(missing()).toBe(true);
    frame.candidate.set(frame.source);
    for (let x = 58; x < 70; x++) {
      const offset = ((base(x) + 1) * width + x) * 4;
      frame.candidate.fill(173, offset, offset + 3);
    }
    expect(missing()).toBe(false);
    console.info('composite sweep checks', { reached: 3, triggered: 1, adversarialRejected: 2 });
  });
});
