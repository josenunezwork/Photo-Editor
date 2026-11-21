import { readFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { checkOverlayStructure, evaluateOverlayStructure } from '@/lib/automation/generalImage/overlayStructureGate';
import { overlayStrokeFootprint } from '@/lib/automation/generalImage/overlayStrokeFootprint';

describe('overlay structure delivery check', () => {
  it.each(['T3-mailbox-text-02', 'T4-mailbox-text-04', 'T5-mailbox-text-39'])('preserves the observed pass and rejects the redraw on %s', task => {
    const read = (name: string) => PNG.sync.read(readFileSync(new URL(`./__fixtures__/overlay-structure/${task}/${name}.png`, import.meta.url)));
    const { data: source, width, height } = read('source');
    const check = (name: string) => checkOverlayStructure(source, read(name).data, width, height, { colour: 'red' }, null);
    expect(check('gemini-pass').pass).toBe(true);
    expect(check('openai-first')).toMatchObject({ pass: false, worstTile: expect.objectContaining({ width: 24, height: 24 }) });
    const footprint = overlayStrokeFootprint(source, width, height, 'red')!;
    const provider = read('openai-first').data;
    const clipped = new Uint8Array(source);
    for (let i = 0; i < footprint.alpha.length; i++) {
      if (footprint.alpha[i]) clipped.set(provider.subarray(i * 4, i * 4 + 3), i * 4);
    }
    expect(evaluateOverlayStructure(source, clipped, width, height, footprint.alpha).pass).toBe(true);
    expect(checkOverlayStructure(source, clipped, width, height, { colour: 'red' }, null).pass).toBe(false);

  });

  it('rejects a moved seam and altered original plate without any semantic detector', () => {
    const width = 180;
    const height = 120;
    const make = (seam: number, ink: number, overlay: boolean) => {
      const rgba = new Uint8Array(width * height * 4).fill(255);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const off = (y * width + x) * 4;
          let tone = 180;
          if (x >= seam && x < seam + 2) tone = 50;
          if (x >= 110 && x < 146 && y >= 61 && y < 83) tone = x % ink === 0 ? 20 : 237;
          rgba.fill(tone, off, off + 3);
          if (overlay && x >= 12 && x < 48 && y >= 12 && y < 18) rgba.set([207, 57, 45], off);
        }
      }
      return rgba;
    };
    const source = make(73, 4, true);
    const footprint = overlayStrokeFootprint(source, width, height, 'red')!.alpha;
    expect(evaluateOverlayStructure(source, make(73, 4, false), width, height, footprint).pass).toBe(true);
    expect(evaluateOverlayStructure(source, make(78, 4, false), width, height, footprint).pass).toBe(false);
    expect(evaluateOverlayStructure(source, make(73, 7, false), width, height, footprint).pass).toBe(false);
  });
});
