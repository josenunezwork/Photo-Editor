import { describe, expect, it } from 'vitest';

import { createRasterLayer, createTextContent } from '@/model/Layer';

import {
  detectUniformTextCornerScale,
  MAX_TEXT_FONT_SIZE,
  MIN_TEXT_FONT_SIZE,
  scaleTextContentUniformly,
  tryNormalizeTextUpdate,
} from './textStateHelpers';

describe('tryNormalizeTextUpdate', () => {
  it('rebases legacy content replacements without dropping the current run sidecars', () => {
    const current = {
      ...createTextContent(80, 40),
      content: 'ab',
      runs: [{ start: 0, end: 2, style: { bold: true } }],
    };

    const result = tryNormalizeTextUpdate(current, { content: 'axb' }, 80, 40);

    expect(result).toMatchObject({ ok: true, text: { content: 'axb', runs: [{ start: 0, end: 3, style: { bold: true } }] } });
  });

  it('keeps absent and explicitly-cleared style sidecars distinct', () => {
    const current = {
      ...createTextContent(80, 40),
      content: 'ab',
      runs: [{ start: 0, end: 2, style: { bold: true } }],
    };

    const retained = tryNormalizeTextUpdate(current, { content: 'axb' }, 80, 40);
    const cleared = tryNormalizeTextUpdate(current, { content: 'axb', runs: undefined }, 80, 40);

    expect(retained.ok && retained.text.runs).toHaveLength(1);
    expect(cleared).toMatchObject({ ok: true, text: { content: 'axb' } });
    expect(cleared.ok && cleared.text.runs).toBeUndefined();
  });

  it('does not rebase an explicitly supplied sidecar before admitting it', () => {
    const content = Array.from({ length: 257 }, (_value, index) => 'x' + index.toString()).join('\n');
    const current = {
      ...createTextContent(80, 40),
      content,
      paragraphs: Array.from({ length: 256 }, (_value, index) => ({ index, style: { spaceBefore: 1 } })),
    };

    const replacement = [{ index: 0, style: { spaceAfter: 2 } }];
    const result = tryNormalizeTextUpdate(current, { content: 'replacement', paragraphs: replacement }, 80, 40);

    expect(result).toEqual(expect.objectContaining({ ok: true }));
    expect(result.ok && result.text.paragraphs).toEqual(replacement);
  });
});

describe('scaleTextContentUniformly', () => {
  it('scales font sizes, run sizes, spacing, paragraph metrics, and box dimensions uniformly', () => {
    const current = {
      ...createTextContent(120, 60),
      content: 'Sale\nToday',
      fontSize: 36,
      letterSpacing: 2,
      baselineShift: -4,
      spaceBefore: 6,
      spaceAfter: 8,
      firstLineIndent: 10,
      boxWidth: 100,
      boxHeight: 50,
      runs: [{ start: 0, end: 4, style: { fontSize: 48, letterSpacing: 1.5, baselineShift: 2 } }],
      paragraphs: [{ index: 1, style: { spaceBefore: 4, spaceAfter: 5, firstLineIndent: -6 } }],
    };

    const scaled = scaleTextContentUniformly(current, 2.5);
    expect(scaled).not.toBeNull();
    expect(scaled).toMatchObject({
      fontSize: 90,
      letterSpacing: 5,
      baselineShift: -10,
      spaceBefore: 15,
      spaceAfter: 20,
      firstLineIndent: 25,
      boxWidth: 250,
      boxHeight: 125,
      runs: [{ start: 0, end: 4, style: { fontSize: 120, letterSpacing: 3.8, baselineShift: 5 } }],
      paragraphs: [{ index: 1, style: { spaceBefore: 10, spaceAfter: 12.5, firstLineIndent: -15 } }],
    });
  });

  it('returns null when scale is invalid or any font size leaves bounds', () => {
    const base = { ...createTextContent(80, 40), content: 'Price', fontSize: 36 };
    expect(scaleTextContentUniformly(base, 0)).toBeNull();
    expect(scaleTextContentUniformly(base, -1)).toBeNull();
    expect(scaleTextContentUniformly(base, Number.NaN)).toBeNull();
    expect(scaleTextContentUniformly(base, (MAX_TEXT_FONT_SIZE + 1) / 36)).toBeNull();
    expect(scaleTextContentUniformly(base, (MIN_TEXT_FONT_SIZE - 0.5) / 36)).toBeNull();

    const withLargeRun = {
      ...base,
      fontSize: 36,
      runs: [{ start: 0, end: 5, style: { fontSize: 220 } }],
    };
    expect(scaleTextContentUniformly(withLargeRun, 2)).toBeNull();
  });
});

describe('detectUniformTextCornerScale', () => {
  it('extracts uniform scale and scaled top-left on unrotated and rotated corners, rejecting non-uniform or warped quads', () => {
    const layer = createRasterLayer({ id: 't', name: 'Text', width: 40, height: 20, offset: { x: 10, y: 15 } });
    layer.text = { ...createTextContent(40, 20), content: 'Sale', fontSize: 24 };
    const before = [{ x: 10, y: 15 }, { x: 50, y: 15 }, { x: 50, y: 35 }, { x: 10, y: 35 }] as const;
    const uniform = [{ x: 10, y: 15 }, { x: 130, y: 15 }, { x: 130, y: 75 }, { x: 10, y: 75 }] as const;
    expect(detectUniformTextCornerScale(layer, before, uniform)).toEqual({ scale: 3, nextOffset: { x: 10, y: 15 } });

    const theta = Math.PI / 6;
    const ux = Math.cos(theta);
    const uy = Math.sin(theta);
    const vx = -uy;
    const vy = ux;
    const rotOrigin = { x: 20, y: 30 };
    const rotBefore = [
      rotOrigin,
      { x: rotOrigin.x + 40 * ux, y: rotOrigin.y + 40 * uy },
      { x: rotOrigin.x + 40 * ux + 20 * vx, y: rotOrigin.y + 40 * uy + 20 * vy },
      { x: rotOrigin.x + 20 * vx, y: rotOrigin.y + 20 * vy },
    ] as const;
    const rotAfter = [
      { x: 5, y: 12 },
      { x: 5 + 80 * ux, y: 12 + 80 * uy },
      { x: 5 + 80 * ux + 40 * vx, y: 12 + 80 * uy + 40 * vy },
      { x: 5 + 40 * vx, y: 12 + 40 * vy },
    ] as const;
    const rotDetected = detectUniformTextCornerScale({ ...layer, rotation: theta }, rotBefore, rotAfter);
    expect(rotDetected).not.toBeNull();
    expect(rotDetected!.scale).toBeCloseTo(2, 8);
    expect(rotDetected!.nextOffset).toEqual({ x: 5, y: 12 });

    const nonUniform = [{ x: 10, y: 15 }, { x: 130, y: 15 }, { x: 130, y: 45 }, { x: 10, y: 45 }] as const;
    expect(detectUniformTextCornerScale(layer, before, nonUniform)).toBeNull();

    // Small-scale shrink must still reject relative non-uniformity (e.g. 0.05 vs 0.0509).
    const nonUniformShrink = [
      { x: 10, y: 15 },
      { x: 10 + 40 * 0.05, y: 15 },
      { x: 10 + 40 * 0.05, y: 15 + 20 * 0.0509 },
      { x: 10, y: 15 + 20 * 0.0509 },
    ] as const;
    expect(detectUniformTextCornerScale(layer, before, nonUniformShrink)).toBeNull();

    const perspective = [{ x: 10, y: 15 }, { x: 130, y: 20 }, { x: 130, y: 75 }, { x: 10, y: 75 }] as const;
    expect(detectUniformTextCornerScale(layer, before, perspective)).toBeNull();

    expect(detectUniformTextCornerScale({ ...layer, locked: true }, before, uniform)).toBeNull();
    expect(detectUniformTextCornerScale({ ...layer, size: { w: 80, h: 20 } }, before, uniform)).toBeNull();
  });
});
