import { afterEach, describe, expect, it, vi } from 'vitest';
import { composePaidCarrierResult } from './composePaidCarrierResult';
import { FOLLOW_STOP } from './followShadow';

// Synthetic only. The hardware check is the stand-in for any later check: it refuses by where the zone was written.
const audit = vi.hoisted(() => ({ refuses: null as null | ((zone: Uint8Array) => Partial<Record<string, number>>), zones: [] as number[] }));
vi.mock('@/lib/automation/generalImage/throughInkHardware', async load => {
  const real = await load<typeof import('@/lib/automation/generalImage/throughInkHardware')>();
  return { ...real, auditHardwareInventory: (input: Parameters<typeof real.auditHardwareInventory>[0]) => {
    const found = real.auditHardwareInventory(input), zone = input.authorizedWriteMask;
    audit.zones.push(zone.reduce((n, v) => n + (v ? 1 : 0), 0));
    return { ...found, stats: { ...found.stats, ...audit.refuses?.(zone) } };
  } };
});
afterEach(() => { audit.refuses = null; audit.zones = []; });

const W = 320, H = 240, N = W * H;
/** A target whose shadow runs 40 px past the write zone, at x = 190. */
const inZone = (x: number, y: number) => x >= 110 && x < 190 && y >= 70 && y < 150;
const inCore = (x: number, y: number) => x >= 130 && x < 170 && y >= 90 && y < 130;
const shade = (x: number, y: number) => y < 85 || y > 135 || x < 170 ? 1 : 1 - 0.35 * Math.max(0, 1 - (x - 170) / 65) * Math.min(1, (y - 84) / 12, (136 - y) / 12);
const raster = (tone: (x: number, y: number) => number, seed: number) => {
  const data = new Uint8Array(N * 4).fill(255);
  for (let i = 0; i < N; i++) {
    const x = i % W, y = Math.floor(i / W), n = Math.sin(x * 12.9898 + y * 78.233 + seed * 37.719) * 43758.5453;
    data.fill(Math.round(tone(x, y) + (n - Math.floor(n) - 0.5) * 3), i * 4, i * 4 + 3);
  }
  return data;
};
const plane = (test: (x: number, y: number) => boolean) => Uint8Array.from({ length: N }, (_, i) => test(i % W, Math.floor(i / W)) ? 255 : 0);

function compose(follow: boolean, trace: Record<string, number | string> = {}, reply: (x: number, y: number) => number = () => 170, followShadows: boolean | undefined = true) {
  const source = raster((x, y) => inCore(x, y) ? 235 : 170 * shade(x, y), 1), mask = new Uint8Array(N * 4), zone = plane(inZone), frame = raster(reply, 2);
  zone.forEach((value, i) => { if (value) mask.fill(255, i * 4, i * 4 + 4); });
  const result = composePaidCarrierResult({ source, frame, mask, width: W, height: H, target: { source, mask, width: W, height: H },
    focus: null, fullFrame: true, gateMode: 'off', targetRects: null, regionalPatch: true, patchKind: 'remove', prompt: 'Remove it.',
    softZone: { core: plane(inCore) }, checkTrace: trace, ...(followShadows ? { followShadows } : {}), ...(follow ? { follow: zone.map(value => 255 - value) } : {}) });
  expect(frame.some(value => value !== 0), 'the reply is wiped').toBe(false);
  return result;
}
const outsideZone = (zone: Uint8Array) => zone.some((value, i) => value && !inZone(i % W, Math.floor(i / W)));
const refusal = (follow: boolean) => { try { compose(follow); } catch (error) { return error; } return null; };

describe('following is off unless asked for', () => {
  it('gives the result without following, says so, and composes once', () => {
    const plain = compose(false);
    expect(compose(true).pixels, 'this reply has a shadow to follow').not.toEqual(plain.pixels);
    audit.zones = [];
    const off = compose(true, {}, undefined, false);
    expect(off.pixels).toEqual(plain.pixels);
    expect(off.measurements).toEqual({ ...plain.measurements, followedShadowOff: 1 });
    expect(audit.zones).toHaveLength(1);
  });
});

describe('a followed shadow that makes a later check refuse', () => {
  it('is dropped, and the result is the one without following', () => {
    const plain = compose(false), trace: Record<string, number | string> = {};
    audit.zones = [];
    audit.refuses = zone => outsideZone(zone) ? { erasedCount: 1 } : {};
    const kept = compose(true, trace);
    expect(kept.pixels).toEqual(plain.pixels);
    expect(kept.measurements).toEqual({ ...plain.measurements, followedShadowDropped: 1, followedShadowStop: FOLLOW_STOP.refusedLater });
    expect(trace.rejectedCheck, 'an accepted result names no refusal').toBeUndefined();
    expect(audit.zones).toHaveLength(2);
  });

  it('refuses for the reason it gives without following when both are refused', () => {
    audit.refuses = zone => outsideZone(zone) ? { erasedCount: 1 } : { hallucinatedCount: 2 };
    const plain = refusal(false);
    expect(String(plain)).toContain('invented=2');
    expect(refusal(true)).toEqual(plain);
  });

  it('composes once when following is accepted, or when no shadow was followed', () => {
    const followed = compose(true);
    expect(followed.measurements.followedShadowPixels).toBeGreaterThan(700);
    expect(followed.measurements.followedShadowDropped).toBeUndefined();
    expect(audit.zones).toHaveLength(1);
    audit.zones = [];
    audit.refuses = () => ({ erasedCount: 1 });
    // This reply kept the shadow, so nothing was followed and a second try could only repeat the refusal.
    expect(() => compose(true, {}, (x, y) => 170 * shade(x, y))).toThrow('erased=1');
    expect(audit.zones).toHaveLength(1);
  });
});
