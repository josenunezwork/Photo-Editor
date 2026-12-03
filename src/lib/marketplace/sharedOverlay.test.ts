import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  planSharedOverlays, renderSharedOverlay, sampleSharedOverlay, sharedOverlayRegion,
  type OverlayEstimate, type OverlaySample,
} from './sharedOverlay';

const width = 600, height = 600;
const region = sharedOverlayRegion(width, height);
const narrowDigests = {
  'ring-fill': {
    estimate: 'c0a126f9d59135ea6d07c74925003bcdb946a264f134abb33d5803051e32c86a',
    renders: 'e22c16707ee6d3d6251b253ddf19327bf86d57cfe6fffd660aef89a7ebd392aa',
    fits: 'd13374761f4b8fa1bd8b77e6d0b39545d2e73bf1b163763e712faa9d8a57f099',
  },
  unmix: {
    estimate: '1af5a102252d944f40373b8b2ace7306babf598d15b40e52641ef85f0932b74f',
    renders: '147f1e7a90f3ada2b8e48cb30fa0c3f824b032822d4e72ea703211db4c5edb07',
    fits: 'be50d10e8915e5252293e371dba351ddc5ceb8dc798ce466a4e7f02b1bfd35f0',
  },
};

function scene(index: number, dx = 0, dy = 0, backdrop = 255, louvers?: 'touching' | 'clear') {
  const clean = new Uint8Array(width * height * 4).fill(255);
  const mask = new Uint8Array(width * height);
  const louverMask = new Uint8Array(width * height);
  for (let p = 0; p < mask.length; p++) {
    const x = p % width - region.x, y = Math.floor(p / width) - region.y;
    const product = x < -150 + index * 3 && y >= -250 && y < -60;
    const louver = louvers !== undefined && x >= (louvers === 'touching' ? 108 : 114)
      && y >= 19 && y < 32 && (y - 19) % 4 < 2;
    const substrate = louver ? 90 : product ? 25 + index * 13 : backdrop;
    clean.fill(substrate, p * 4, p * 4 + 3);
    louverMask[p] = Number(louver);
  }
  const rgba = clean.slice();
  for (let y = 0; y < 13; y++) {
    for (let x = 0; x < 48; x++) {
      if ((x > 10 && x < 16) || (x > 30 && x < 36)) continue;
      if ((x === 3 || x === 21 || x === 42) && y > 3 && y < 8) continue;
      const p = (region.y + 26 + dy + y) * width + region.x + 60 + dx + x;
      mask[p] = 1;
      const alpha = y === 0 || y === 12 ? .55 : .75;
      const ink = x <= 10 ? [59, 41, 22] : x <= 30 ? [43, 21, 90] : [20, 50, 34];
      ink.forEach((value, c) => { rgba[p * 4 + c] = Math.round((1 - alpha) * backdrop + alpha * value); });
    }
  }
  const source = { width, height, rgba };
  const id = `scene-${index}`;
  return { source, clean, mask, louverMask, sample: sampleSharedOverlay(id, id, source)! };
}

function differences(fixture: ReturnType<typeof scene>, output: Uint8Array) {
  const { source: { rgba }, clean, mask, louverMask } = fixture;
  let exterior = 0, alpha = 0, louverMax = 0, beforeError = 0, afterError = 0;
  for (let p = 0; p < mask.length; p++) {
    const i = p * 4;
    if (rgba[i + 3] !== output[i + 3]) alpha++;
    if (!mask[p] && (rgba[i] !== output[i] || rgba[i + 1] !== output[i + 1] || rgba[i + 2] !== output[i + 2])) exterior++;
    for (let c = 0; c < 3; c++) {
      if (louverMask[p]) louverMax = Math.max(louverMax, Math.abs(output[i + c]! - rgba[i + c]!));
      if (mask[p]) {
        beforeError += Math.abs(rgba[i + c]! - clean[i + c]!);
        afterError += Math.abs(output[i + c]! - clean[i + c]!);
      }
    }
  }
  return { exterior, alpha, louverMax, beforeError, afterError };
}

function estimateDigest({ width, height, mode, mask, alpha, ink }: OverlayEstimate) {
  const values = Buffer.alloc((alpha.length + ink.length) * 4);
  alpha.forEach((value, i) => values.writeFloatLE(value, i * 4));
  ink.forEach((value, i) => values.writeFloatLE(value, (alpha.length + i) * 4));
  return createHash('sha256').update(JSON.stringify([width, height, mode])).update(mask).update(values).digest('hex');
}

function checkedBorderSamples() {
  const width = 85, height = 160;
  const region = sharedOverlayRegion(width, height);
  return Array.from({ length: 6 }, (_, i) => {
    const rgba = new Uint8Array(width * height * 4).fill(255);
    for (let y = 2; y < region.height - 2; y++) {
      for (let x = 2; x < region.width - 2; x++) {
        const value = (x * (17 + 2 * i) + y * (11 + i) + x * y * (i + 1)) % 97 < 42 ? 25 : 255;
        const p = ((region.y + y) * width + region.x + x) * 4;
        rgba.fill(value, p, p + 3);
      }
    }
    const id = `border-${i}`;
    const sample = sampleSharedOverlay(id, id, { width, height, rgba })!;
    expect(sample.edges.length).toBeGreaterThanOrEqual(8);
    const data = new Proxy(sample.crop.data, {
      get(data, key) {
        if (typeof key === 'string') {
          const at = Number(key);
          if (Number.isInteger(at) && (at < 0 || at >= data.length)) throw new RangeError('Crop read outside the raster');
        }
        return Reflect.get(data, key, data);
      },
    });
    return { ...sample, crop: { ...sample.crop, data } };
  });
}

describe('shared corner overlays', () => {
  it('recovers three -7 pixel shifts with no writes outside the planted artwork', () => {
    const frames = Array.from({ length: 8 }, (_, i) => scene(i, 0, i < 5 ? 0 : -7));
    const onWideSearch = vi.fn();
    const { cohorts } = planSharedOverlays(frames.map(f => f.sample), { onWideSearch });
    expect(cohorts).toHaveLength(1);
    expect(onWideSearch).toHaveBeenCalledTimes(30);
    const { estimate, fits } = cohorts[0]!;
    expect(fits.size).toBe(8);
    expect(estimate.alpha.every(Number.isFinite) && estimate.ink.every(Number.isFinite)).toBe(true);
    for (const [i, frame] of frames.entries()) {
      const fit = fits.get(frame.sample.id)!;
      expect(fit).toMatchObject({ status: 'ready', dx: 0, dy: i < 5 ? 0 : -7 });
      expect(fit.correlation).toBeGreaterThanOrEqual(.9);
      expect(fit.correlation).toBeLessThanOrEqual(1);
      const { exterior, alpha, beforeError, afterError } = differences(frame, renderSharedOverlay(frame.source, frame.sample, estimate, fit));
      expect({ exterior, alpha, afterError }).toEqual({ exterior: 0, alpha: 0, afterError: 0 });
      expect(beforeError).toBeGreaterThan(0);
    }
    const { source, sample } = frames[0]!;
    const clipped = { ...fits.get(sample.id)!, dx: estimate.width };
    expect(() => renderSharedOverlay(source, sample, estimate, clipped)).toThrow('Shared overlay offset clips the mask');
  });

  it('runs the surround guard on shifted members with corner louvers', () => {
    const frames = Array.from({ length: 6 }, (_, i) => scene(i));
    const touching = scene(6, 0, -7, 255, 'touching');
    const clear = scene(7, 0, -7, 255, 'clear');
    const onWideSearch = vi.fn();
    const { cohorts } = planSharedOverlays([...frames, touching, clear].map(f => f.sample), { onWideSearch });
    expect(cohorts).toHaveLength(1);
    const { estimate, fits } = cohorts[0]!;
    const touchingFit = fits.get(touching.sample.id)!;
    const clearFit = fits.get(clear.sample.id)!;
    expect(onWideSearch).toHaveBeenCalled();
    expect(touchingFit).toMatchObject({ status: 'unsafe-surround', dx: 0, dy: -7 });
    expect(touchingFit.surroundMax).toBe(165);
    expect(clearFit).toMatchObject({ status: 'ready', dx: 0, dy: -7, surroundMax: 0 });
    const untouched = renderSharedOverlay(touching.source, touching.sample, estimate, touchingFit);
    expect(untouched).toBe(touching.source.rgba);
    expect(differences(touching, untouched).louverMax).toBe(0);
    expect(differences(clear, renderSharedOverlay(clear.source, clear.sample, estimate, clearFit)))
      .toMatchObject({ exterior: 0, alpha: 0, louverMax: 0, afterError: 0 });
  });

  it.each(['ring-fill', 'unmix'] as const)('preserves the narrow-search %s estimate and renders byte for byte', mode => {
    const offsets = [[0, 0], [1, 0], [-1, 1], [1, -1], [-1, 0], [0, -1], [1, 1]] as const;
    const frames = offsets.map(([dx, dy], i) => scene(i, dx, dy, mode === 'ring-fill' ? 255 : 145 + i * 18));
    const onWideSearch = vi.fn();
    const { cohorts } = planSharedOverlays(frames.map(f => f.sample), { onWideSearch });
    expect(cohorts).toHaveLength(1);
    expect(onWideSearch).not.toHaveBeenCalled();
    const { estimate, fits } = cohorts[0]!;
    expect(estimate.mode).toBe(mode);
    expect(Array.from(fits.values(), ({ status }) => status)).toEqual(Array(7).fill('ready'));
    const renderHash = createHash('sha256');
    for (const { source, sample } of frames) {
      renderHash.update(renderSharedOverlay(source, sample, estimate, fits.get(sample.id)!));
    }
    const fitHash = createHash('sha256').update(JSON.stringify([...fits])).digest('hex');
    const digests = { estimate: estimateDigest(estimate), renders: renderHash.digest('hex'), fits: fitHash };
    expect(digests).toEqual(narrowDigests[mode]);
  });

  it('scores all six border scenes without reading past the crop or admitting unrelated edges', () => {
    const samples: OverlaySample[] = checkedBorderSamples();
    const onWideSearch = vi.fn();
    const { cohorts, abstentions } = planSharedOverlays(samples, { onWideSearch });
    expect(onWideSearch).toHaveBeenCalledTimes(30);
    expect(cohorts).toHaveLength(0);
    expect([...abstentions.values()]).toEqual(Array(6).fill('no-matching-artwork'));
  });
});
