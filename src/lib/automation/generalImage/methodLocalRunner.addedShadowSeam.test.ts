import { describe, expect, it } from 'vitest';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { compositeLocalContactShadow, runLocalMethod, type LocalMethodSource } from './methodLocalRunner';
import { localMethodCatalog, localMethodIdentity } from './methodLocalCatalog';

const PRODUCT = 20;
const lin = (v: number) => srgbToLinearChannel(v / 255);
const enc = (v: number) => Math.round(255 * linearToSrgbChannel(v));

async function shadowMethod(size: number, background: string, shadow: 'add' | 'keep' | 'remove') {
  const catalog = await localMethodCatalog();
  return {
    schema: 'general-image-method-v6', name: 'White studio', purpose: 'White background and centred product', appliesWhen: 'One complete product', excludes: 'Ambiguous scenes', guidance: '', parameters: [], referenceSlots: [],
    artifact: { kind: 'recipe', execution: 'device-local', capabilityRevision: catalog.revision, referenceProfileDigest: null,
      targetProfile: { width: size, height: size, background, tone: { mode: 'preserve' }, shadow }, limits: catalog.limits,
      helpers: [
        { ...await localMethodIdentity('subject-evidence'), policy: 'plain-or-admitted-matte' },
        { ...await localMethodIdentity('frame-subject'), margin: 0.1 },
        { ...await localMethodIdentity('background-fill'), mode: 'plain-or-admitted-matte' },
        { ...await localMethodIdentity('shadow'), preserve: shadow === 'keep' },
      ], recipe: { id: 'white', name: 'White', description: 'Local studio', loop: 'product-cleanup', tags: [], steps: [{ type: 'fit-to-window' }] },
      checks: [
        { ...await localMethodIdentity('subject-position'), scope: 'subject', unit: 'fraction', required: true, tolerance: 0.025 },
        { ...await localMethodIdentity('subject-fill'), scope: 'subject', unit: 'fraction', required: true, tolerance: 0.04 },
        { ...await localMethodIdentity('background-evenness'), scope: 'background', unit: 'channel-rms', required: true, maximum: 4 },
        { ...await localMethodIdentity('source-preservation'), scope: 'subject', unit: 'fraction', required: true, maximum: 0 },
        { ...await localMethodIdentity('output-size'), scope: 'output', unit: 'pixels', required: true },
      ], onCheckFailure: 'needs-check' },
  };
}

/** A dark square whose bottom two rows fade through alpha 0.5 and 0.1, placed at scale ~1 in a 240 px frame. */
function rampedSquare(): LocalMethodSource {
  const width = 400, height = 320, rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const inside = x >= 120 && x < 280 && y >= 60 && y < 252;
    const a = !inside ? 0 : y === 251 ? 26 : y === 250 ? 128 : 255;
    rgba.set([PRODUCT, PRODUCT, PRODUCT, a], (y * width + x) * 4);
  }
  return { width, height, rgba, identity: 'source', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' };
}

async function run(background: string, shadow: 'add' | 'keep' | 'remove') {
  const result = await runLocalMethod(await shadowMethod(240, background, shadow), rampedSquare());
  if (result.status !== 'checks-passed') throw new Error(JSON.stringify(result.receipt.failures));
  return result;
}

describe('added contact shadow under the soft product edge', () => {
  for (const background of ['#ffffff', '#808080']) {
    it(`leaves no light line between product and shadow on ${background}`, async () => {
      const added = await run(background, 'add');
      const plain = await run(background, 'remove');
      const { preview, shadowAlpha, transform } = added.candidate;
      const { width, height, rgba } = preview;
      const bg = Number.parseInt(background.slice(1, 3), 16);
      let seams = 0, columns = 0, shadedEdge = 0, opaque = 0;
      for (let x = Math.ceil(transform.placedBox.left) + 4; x < Math.floor(transform.placedBox.right) - 4; x++) {
        columns++;
        for (let y = Math.floor(transform.placedBox.bottom) - 6; y < height - 1; y++) {
          const at = (row: number) => rgba[(row * width + x) * 4]!;
          if (at(y) - Math.max(at(y - 1), at(y + 1)) > 2) seams++;
          const before = plain.candidate.preview.rgba[(y * width + x) * 4]!;
          // Soft edge: the plain render is neither the product nor the backdrop.
          if (before !== PRODUCT && before !== bg && shadowAlpha![y * width + x]) shadedEdge++;
        }
      }
      for (let i = 0; i < width * height; i++) {
        const p = plain.candidate.preview.rgba.subarray(i * 4, i * 4 + 4);
        if (p[0] !== PRODUCT || p[1] !== PRODUCT || p[2] !== PRODUCT) continue;
        opaque++;
        expect(rgba.subarray(i * 4, i * 4 + 4)).toEqual(p);
      }
      expect(columns).toBeGreaterThan(100);
      expect(opaque).toBeGreaterThan(20_000);
      expect(seams).toBe(0);
      expect(shadedEdge).toBeGreaterThanOrEqual(columns);
    });
  }

  it('matches the kept layer stack: backdrop, black layer masked by the plane, subject on top', async () => {
    for (const background of ['#ffffff', '#808080']) {
      const added = await run(background, 'add');
      const plain = await run(background, 'remove');
      const bg = Number.parseInt(background.slice(1, 3), 16), bgLin = lin(bg), fgLin = lin(PRODUCT);
      const { rgba, width, height } = added.candidate.preview;
      let worst = 0, compared = 0;
      for (let i = 0; i < width * height; i++) {
        const opacity = added.candidate.shadowAlpha![i]!;
        if (!opacity) continue;
        // Recover the subject coverage from the unshadowed render of a one-colour product.
        const a = Math.max(0, Math.min(1, (bgLin - lin(plain.candidate.preview.rgba[i * 4]!)) / (bgLin - fgLin)));
        const stack = enc(a * fgLin + (1 - a) * bgLin * (1 - opacity / 255));
        worst = Math.max(worst, Math.abs(rgba[i * 4]! - stack));
        compared++;
      }
      expect(compared).toBeGreaterThan(500);
      expect(worst).toBeLessThanOrEqual(2);
    }
  });

  it('composites the subject over the darkened backdrop for every coverage, leaving opaque pixels untouched', () => {
    const alphas = [0, 0.02, 0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 0.99, 1];
    const opacities = [0, 1, 8, 20, 33, 50, 66];
    const products = [[20, 20, 20], [200, 40, 90], [250, 250, 250]] as const;
    for (const background of [[255, 255, 255], [128, 128, 128], [242, 236, 220]] as const) {
      const n = alphas.length * opacities.length * products.length;
      const rgba = new Uint8Array(n * 4), alpha = new Float32Array(n), plane = new Uint8Array(n), expected: number[] = [];
      let i = 0;
      for (const a of alphas) for (const opacity of opacities) for (const fg of products) {
        alpha[i] = a; plane[i] = opacity;
        for (let c = 0; c < 3; c++) {
          const f = lin(fg[c]!), b = lin(background[c]!);
          rgba[i * 4 + c] = enc(a * f + (1 - a) * b);
          expected.push(a >= 1 ? rgba[i * 4 + c]! : enc(a * f + (1 - a) * b * (1 - opacity / 255)));
        }
        rgba[i * 4 + 3] = 255;
        i++;
      }
      const opaqueBefore = rgba.slice();
      compositeLocalContactShadow({ width: n, height: 1, rgba, alpha, addedShadowAlpha: plane } as never, background as unknown as [number, number, number]);
      let worst = 0;
      for (let p = 0; p < n; p++) for (let c = 0; c < 3; c++) {
        worst = Math.max(worst, Math.abs(rgba[p * 4 + c]! - expected[p * 3 + c]!));
        if (alpha[p]! >= 1 || !plane[p]) expect(rgba[p * 4 + c]).toBe(opaqueBefore[p * 4 + c]);
      }
      expect(worst).toBeLessThanOrEqual(2);
    }
  });

  it('keeps shadow keep and remove outputs and the added-shadow background check as on main', async () => {
    const digests: Record<string, string> = {};
    for (const shadow of ['keep', 'remove'] as const) for (const background of ['#ffffff', '#808080']) {
      const result = await run(background, shadow);
      digests[`${shadow} ${background}`] = `${result.receipt.outputPixelDigest} ${result.candidate.shadowAlpha ? await sha256Bytes(result.candidate.shadowAlpha) : 'null'}`;
    }
    const evenness: Record<string, unknown> = {};
    for (const background of ['#ffffff', '#808080']) {
      const result = await run(background, 'add');
      evenness[background] = result.receipt.checks.find(check => check.metric === 'background-evenness')?.value;
    }
    expect(digests).toEqual(MAIN_DIGESTS);
    expect(evenness).toEqual(MAIN_EVENNESS);
  });
});

/** Recorded from main at cfb25a7e1ed1: shadow keep and remove must stay byte-identical. */
const MAIN_DIGESTS: Record<string, string> = {
  'keep #ffffff': 'ea94e436a40031656df2c3fe7c94e8f0b05a85a0fbf5049c9604602f99576081 null',
  'keep #808080': '3dd1a1c80780715d02329a0e331bab8761d97722cd803f0c236cf6784cf31365 null',
  'remove #ffffff': 'ea94e436a40031656df2c3fe7c94e8f0b05a85a0fbf5049c9604602f99576081 null',
  'remove #808080': '3dd1a1c80780715d02329a0e331bab8761d97722cd803f0c236cf6784cf31365 null',
};
const MAIN_EVENNESS: Record<string, unknown> = { '#ffffff': 0, '#808080': 0 };
