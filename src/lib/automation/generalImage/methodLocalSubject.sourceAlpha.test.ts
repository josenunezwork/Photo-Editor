import { describe, expect, it, vi } from 'vitest';
import { MASK_COVERAGE_MAX, maskSanity } from '@/lib/marketplace/subject';
import { deriveClassicalSubject, deriveLocalSubjectEvidence, LOCAL_OBJECT_ROUTE, localMethodWorkingSource, sourceHasTransparentExterior } from './methodLocalSubject';

// Only the opaque flood-fill case replaces the plain route; every other case runs the real one.
const state = vi.hoisted(() => ({ plainAlpha: null as Uint8Array | null, plainCalls: 0 }));
vi.mock('@/lib/marketplace/plainBackgroundCutout', async original => {
  const real = await original<typeof import('@/lib/marketplace/plainBackgroundCutout')>();
  return {
    ...real,
    chooseMarketplaceCutout: (...args: Parameters<typeof real.chooseMarketplaceCutout>) => {
      state.plainCalls += 1;
      return state.plainAlpha
        ? { alpha: state.plainAlpha, method: 'plain-background', sweep: null, seedAlpha: null } as unknown as ReturnType<typeof real.chooseMarketplaceCutout>
        : real.chooseMarketplaceCutout(...args);
    },
  };
});

/** A tall product: an inset rounded rectangle at `inside` alpha, `outside` alpha everywhere else. */
function product(width: number, height: number, inset: number, radius: number, outside: number, inside = 255, insetY = inset) {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = (y * width + x) * 4;
    const dx = Math.max(inset + radius - x, 0, x - (width - 1 - inset - radius));
    const dy = Math.max(insetY + radius - y, 0, y - (height - 1 - insetY - radius));
    const isIn = x >= inset && x < width - inset && y >= insetY && y < height - insetY && dx * dx + dy * dy <= radius * radius;
    rgba[i] = 90; rgba[i + 1] = 110; rgba[i + 2] = 130; rgba[i + 3] = isIn ? inside : outside;
  }
  return { width, height, rgba };
}

describe('deriveClassicalSubject on a source-alpha cut-out', () => {
  it('admits a tightly cropped transparent cut-out whose matte covers more than the generic ceiling', () => {
    const source = product(543, 1000, 6, 30, 0);
    const working = localMethodWorkingSource(source);
    const coverage = maskSanity(Uint8Array.from({ length: working.width * working.height }, (_, i) => working.data[i * 4 + 3]!), working).coverage;
    expect(coverage).toBeGreaterThan(MASK_COVERAGE_MAX);
    expect(sourceHasTransparentExterior(source.rgba)).toBe(true);
    const classical = deriveClassicalSubject(source);
    expect(classical.hasAlpha).toBe(true);
    expect(classical.evidence.reason).toBeNull();
    expect(classical.evidence.route).toBe('source-alpha');
    expect(classical.evidence.confidence).toBe(1);
    expect(classical.evidence.alpha?.length).toBe(543 * 1000);
    // The admitted matte is the source's own alpha, byte for byte.
    expect(classical.evidence.alpha?.every((value, i) => value === source.rgba[i * 4 + 3])).toBe(true);
  });

  it('keeps later checks: a cut-out that runs off the frame edge is still refused, not on coverage', () => {
    // Full height, 20 px clear each side: 7% of the frame is transparent, and the product touches top and bottom.
    const classical = deriveClassicalSubject(product(543, 1000, 20, 0, 0, 255, 0));
    expect(classical.evidence.reason).toMatch(/touches .* of the frame border/);
  });

  it('refuses an opaque photo wrapped in PNG with one alpha-254 pixel', () => {
    const sham = product(543, 1000, 0, 0, 255);
    sham.rgba[3] = 254;
    expect(sourceHasTransparentExterior(sham.rgba)).toBe(false);
    const classical = deriveClassicalSubject(sham);
    expect(classical.hasAlpha).toBe(true);
    expect(classical.evidence.reason).toMatch(/^mask covers 1\.000 of the frame \(> 0\.85\)/);
    expect(classical.evidence.alpha).toBeNull();
  });

  it('refuses a source whose clear pixels are under 1% of the frame', () => {
    // Only the four corners outside a radius-8 rounding are transparent: far under 1% of the frame.
    const nearlyOpaque = product(543, 1000, 0, 8, 0);
    expect(sourceHasTransparentExterior(nearlyOpaque.rgba)).toBe(false);
    expect(deriveClassicalSubject(nearlyOpaque).evidence.reason).toMatch(/^mask covers 1\.000 of the frame \(> 0\.85\)/);
  });

  it('still refuses an opaque plain-route flood fill above the ceiling', () => {
    const opaque = product(200, 200, 0, 0, 255);
    const working = localMethodWorkingSource(opaque);
    state.plainAlpha = new Uint8Array(working.width * working.height);
    // A flood fill that kept 0.9 of the frame (rows 10% down from the top stay out), away from the side edges.
    for (let y = 0; y < working.height; y += 1) for (let x = 0; x < working.width; x += 1) {
      if (y >= working.height * 0.1) state.plainAlpha[y * working.width + x] = 255;
    }
    state.plainCalls = 0;
    try {
      const classical = deriveClassicalSubject(opaque);
      expect(state.plainCalls).toBe(1);
      expect(classical.hasAlpha).toBe(false);
      expect(classical.evidence.reason).toMatch(/^mask covers 0\.9\d\d of the frame \(> 0\.85\)/);
    } finally {
      state.plainAlpha = null;
    }
  });
});

describe('the coverage ceiling on a studio backdrop', () => {
  /** A dark cloth `inset` px clear of each edge; `uneven` runs the white backdrop darker in a band down one side. */
  const cloth = (inset: number, freeStanding = true, uneven = false) => {
    const source = product(600, 600, inset, 0, 255);
    for (let i = 0; i < 600 * 600; i += 1) {
      const x = i % 600, y = Math.floor(i / 600), on = x >= inset && x < 600 - inset && y >= inset && y < 600 - inset;
      const white = uneven && x >= 520 ? 205 : 255;
      source.rgba.set(on ? [30 + (x >> 4) % 3 * 20, 34, 40, 255] : [white, white, white, 255], i * 4);
    }
    return deriveClassicalSubject(source, false, null, undefined, undefined, false, freeStanding).evidence;
  };

  it('admits a large product clear of every frame edge only for a caller whose object model has refused', () => {
    // 21 px clear on 600 is 0.865 of the frame.
    expect(cloth(21)).toMatchObject({ reason: null, route: 'plain-background' });
    expect(cloth(21, false).reason).toMatch(/mask covers 0\.86/);
  });

  it('still refuses one that covers more', () => {
    expect(cloth(17).reason).toMatch(/mask covers 0\.89/);
  });

  it('still refuses one on a border that is not even', () => {
    const alpha = product(600, 600, 21, 0, 0).rgba.filter((_, i) => i % 4 === 3);
    state.plainAlpha = Uint8Array.from(alpha);
    try {
      expect(cloth(21).reason).toBeNull();
      expect(cloth(21, true, true).reason).toMatch(/mask covers 0\.86/);
    } finally { state.plainAlpha = null; }
  });

  it('gives an outline handed to it for a studio photo the same ceiling, unless it touches the frame or came another way', () => {
    const source = product(600, 600, 21, 0, 255), alpha = product(600, 600, 21, 0, 0).rgba.filter((_, i) => i % 4 === 3);
    const judged = (route: string) => deriveLocalSubjectEvidence(source, { alpha, confidence: 0.95, reason: null, route, borderContact: 0 }).reason;
    expect(judged('plain-background')).toBeNull();
    expect(judged(LOCAL_OBJECT_ROUTE)).toMatch(/mask covers/);
    for (let y = 290; y < 310; y += 1) alpha.fill(255, y * 600, y * 600 + 30);
    expect(judged('plain-background')).toMatch(/mask covers/);
  });
});
