import { describe, expect, it } from 'vitest';
import { COLOURS, H, PRODUCT, W, inkColourGone, makeScene, numbersKept, productRetained, surroundFill } from './overlayCaption.fixture';
import { extractOverlayStrokes } from './overlayStrokeMatte';
import { localRemovalProductCover } from './removalProductCover';
import type { PartAtlas } from './layerProgramTypes';

// The overlay-strokes area on the synthetic caption scene (overlayCaption.fixture.ts): saturated italic lettering with a
// soft shadow across a textured grey product with seams and dark door numbers. No photo is read.

const BOX = { x: 20, y: 100, width: 360, height: 220 };

function productAtlas(product: Uint8Array): PartAtlas {
  const meta = { id: 'product', pick: 1, kind: 'product', label: 'product', box: { left: 0, top: 0, right: 10000, bottom: 10000 },
    coverage: 0.2, dominantRgb: [212, 212, 214] as const, reliable: true };
  return {
    workingSize: { width: W, height: H }, nativeSize: { width: W, height: H },
    getMask: ref => ('part' in ref && ref.part === 'product') || ('pick' in ref && ref.pick === 1) ? product : null,
    isReliable: () => true, listPicks: () => [1], listParts: () => ['product'], listPartMeta: () => [meta], getPartMeta: () => meta,
  };
}

describe('extractOverlayStrokes', () => {
  const cases = Object.entries(COLOURS).flatMap(([name, colour]) => [6, 12].map(cell => ({ name, colour, cell })));

  it.each(cases)('selects the lettering and its shadow, not the product or its numbers ($name, $cell px cells)', ({ colour, cell }) => {
    const scene = makeScene(colour, cell);
    const found = extractOverlayStrokes({ data: scene.marked, width: W, height: H }, BOX);
    expect(found.status).toBe('found');
    if (found.status !== 'found') return;
    let ink = 0, inkCovered = 0, numbers = 0, shadow = 0, shadowCovered = 0;
    for (let i = 0; i < W * H; i++) {
      if (scene.ink[i]) { ink++; if (found.mask[i]) inkCovered++; }
      if (scene.numbers[i] && !scene.ink[i] && scene.shade[i]! < 0.01 && found.core[i]) numbers++;
      if (!scene.ink[i] && scene.shade[i]! > 0.2) { shadow++; if (found.mask[i]) shadowCovered++; }
    }
    expect(inkCovered / ink).toBeGreaterThan(0.99);
    expect(shadowCovered / shadow).toBeGreaterThan(0.95);
    expect(numbers).toBe(0);
    // The area passes the product-cover guard, and a surround fill of it removes the ink and keeps the product.
    expect(localRemovalProductCover(productAtlas(scene.product), 'working', { width: W, height: H },
      { roi: { x: 0, y: 0, width: W, height: H }, alpha: found.mask }, { part: 'strokes' }, 'Remove the text')).toBeNull();
    const filled = surroundFill(scene.marked, found.mask);
    expect(productRetained(scene, filled)).toBeGreaterThan(0.88);
    expect(inkColourGone(scene, filled)).toBeGreaterThan(0.99);
    expect(numbersKept(scene, filled, found.mask)).toBeGreaterThan(0.99);
  });

  it('refuses pale lettering on a pale product (too close to separate), whatever its size', () => {
    for (const cell of [6, 12]) {
      const scene = makeScene([226, 216, 204], cell);
      const found = extractOverlayStrokes({ data: scene.marked, width: W, height: H }, BOX);
      expect(found.status).toBe('weak');
    }
  });

  it('finds nothing on a plain surface, and refuses a solid colour panel as strokes', () => {
    const scene = makeScene(COLOURS.red!, 6);
    const plain = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i++) plain.set([200, 201, 203, 255], i * 4);
    expect(extractOverlayStrokes({ data: plain, width: W, height: H }, BOX).status).toBe('none');
    const panel = scene.clean.slice();
    for (let y = PRODUCT.y0 + 50; y < PRODUCT.y1 - 20; y++) for (let x = PRODUCT.x0 + 20; x < PRODUCT.x1 - 20; x++) panel.set([40, 84, 210], (y * W + x) * 4);
    expect(extractOverlayStrokes({ data: panel, width: W, height: H }, BOX).status).toBe('solid');
  });
});
