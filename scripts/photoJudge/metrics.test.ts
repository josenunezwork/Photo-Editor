import { describe, expect, it } from 'vitest';
import { expectedCastDirection, measureLook, megapixelBand, timingSummary } from './metrics';
const image = (r: number, g = r, b = r) => ({ width: 10, height: 10, data: Uint8Array.from(Array.from({ length: 100 }, () => [r, g, b, 255]).flat()) });
describe('photo flags', () => {
  it('uses a strict normalized one-byte MAD threshold', () => {
    expect(measureLook(image(150), image(150)).flags).toContain('nearly-identical');
    expect(measureLook(image(150), image(151)).flags).not.toContain('nearly-identical');
  });
  it('counts newly clipped pixels once and excludes already clipped channels', () => {
    const before = image(120), after = image(120); after.data.fill(255, 0, 8);
    expect(measureLook(before, after).newlyClippedFraction).toBe(.02);
    expect(measureLook(before, after).flags).not.toContain('clipping');
    after.data.fill(0, 8, 12); expect(measureLook(before, after).flags).toContain('clipping');
    expect(measureLook(image(255), image(255)).newlyClippedFraction).toBe(0);
  });
  it('detects a cast introduced on grey without inventing a hue for achromatic input', () => {
    const m = measureLook(image(200), image(220, 190, 175));
    expect(m.flags).toContain('colour-cast'); expect(m.neutralHueShiftDegrees).toBeNull();
    expect(measureLook(image(200), image(210)).flags).not.toContain('colour-cast');
    expect(measureLook(image(200, 20, 30), image(240, 20, 30)).flags).not.toContain('colour-cast');
  });
  it('measures circular hue shift on slightly tinted neutral backgrounds without flagging cast removal', () => {
    const m = measureLook(image(200, 195, 190), image(190, 200, 195));
    expect(m.neutralHueShiftDegrees).toBeCloseTo(120); expect(m.flags).toContain('colour-cast');
    expect(measureLook(image(208, 200, 193), image(200, 200, 200)).flags).not.toContain('colour-cast');
  });
  it('distinguishes intended warm and cool requests from accidental or wrong-direction casts', () => {
    expect(expectedCastDirection('Make it warmer')).toBe('warm');
    expect(expectedCastDirection('golden hour')).toBe('warm');
    expect(expectedCastDirection('winter')).toBe('cool');
    expect(expectedCastDirection('cinematic')).toBe('cool');
    expect(expectedCastDirection('matte fade')).toBeNull();
    expect(expectedCastDirection('enhance')).toBeNull();
    expect(expectedCastDirection('fix the white balance')).toBeNull();

    const warmShift = image(224, 204, 180);
    const coolShift = image(182, 202, 224);
    const greenShift = image(192, 214, 194);
    expect(measureLook(image(204), warmShift, { expectedCast: 'warm' }).flags).not.toContain('colour-cast');
    expect(measureLook(image(204), coolShift, { expectedCast: 'cool' }).flags).not.toContain('colour-cast');
    // Wrong-direction or unrequested casts still raise colour-cast.
    expect(measureLook(image(204), greenShift, { expectedCast: 'warm' }).flags).toContain('colour-cast');
    expect(measureLook(image(204), coolShift, { expectedCast: 'warm' }).flags).toContain('colour-cast');
    expect(measureLook(image(204), warmShift, { expectedCast: null }).flags).toContain('colour-cast');
  });
  it('rejects mismatched dimensions and summarizes only actual drafts', () => {
    expect(() => measureLook(image(20), { ...image(20), width: 9 })).toThrow();
    expect(megapixelBand(4000, 3000)).toBe('12–24 MP');
    const row = { width: 4000, height: 3000, draft: true };
    expect(timingSummary([{ ...row, timeToDraftMs: 100 }, { ...row, timeToDraftMs: 200 }, { ...row, draft: false, timeToDraftMs: null }])[2]).toEqual({ band: '12–24 MP', drafts: 2, medianMs: 150, worstMs: 200 });
  });
});
