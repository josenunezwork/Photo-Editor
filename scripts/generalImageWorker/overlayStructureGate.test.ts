import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { checkOverlayStructure, evaluateOverlayStructure } from '@/lib/automation/generalImage/overlayStructureGate';
import { overlayStrokeFootprint } from '@/lib/automation/generalImage/overlayStrokeFootprint';
import { prepareGeneralImageProgram } from './pythonPreludes';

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

  it('recovers the offset shadow in Mailbox 02 while preserving its slot, plate and edit boundary', () => {
    const path = new URL('./__fixtures__/overlay-structure/T3-mailbox-text-02/source.png', import.meta.url);
    const { data: source, width, height } = PNG.sync.read(readFileSync(path));
    const footprint = overlayStrokeFootprint(source, width, height, 'red')!.alpha;
    const allowed = Buffer.from(footprint);
    for (let y = 285; y < 290; y++) allowed.fill(0, y * width + 490, y * width + 495);
    const caller = `
import sys
raw = sys.stdin.buffer.read()
width, height = map(int, sys.argv[1:])
count = width * height
source = np.frombuffer(raw[:4 * count], dtype=np.uint8).reshape(height, width, 4)
overlay = np.frombuffer(raw[4 * count:5 * count], dtype=np.uint8).reshape(height, width)
allowed = np.frombuffer(raw[5 * count:], dtype=np.uint8).reshape(height, width)
result = unmix_overlay_text(source, overlay, edit_mask=allowed, mode="auto")
sys.stdout.buffer.write(result["pixels"].tobytes())
`;
    const program = prepareGeneralImageProgram(caller)!;
    const result = execFileSync('python3', ['-I', '-c', program.program, String(width), String(height)], {
      input: Buffer.concat([source, footprint, allowed]),
      maxBuffer: source.length + 1024,
      timeout: 20_000,
      env: { ...process.env, OPENBLAS_NUM_THREADS: '1', OMP_NUM_THREADS: '1' },
    });
    expect(result.length).toBe(source.length);

    const crop = (pixels: Buffer, x: number, y: number, w: number, h: number) =>
      Buffer.concat(Array.from({ length: h }, (_, row) => {
        const offset = ((y + row) * width + x) * 4;
        return pixels.subarray(offset, offset + w * 4);
      }));
    const lumaOf = (pixels: Buffer) => Array.from({ length: pixels.length / 4 }, (_, i) =>
      0.299 * pixels[i * 4]! + 0.587 * pixels[i * 4 + 1]! + 0.114 * pixels[i * 4 + 2]!);
    const medianLuma = (pixels: Buffer) => lumaOf(pixels).sort((a, b) => a - b)[Math.floor(pixels.length / 8)]!;
    // These shadow-only samples sit between letters, below the outgoing slot and above the plate.
    const shadow = (pixels: Buffer) => medianLuma(crop(pixels, 534, 409, 7, 4));
    const panelLuma = medianLuma(crop(source, 635, 409, 12, 4));
    expect(panelLuma - shadow(source)).toBeGreaterThan(50);
    expect(Math.abs(shadow(result) - panelLuma)).toBeLessThan(10);
    expect(crop(result, 455, 366, 162, 3)).toEqual(crop(source, 455, 366, 162, 3));
    expect(Math.min(...lumaOf(crop(result, 478, 374, 54, 1)))).toBeGreaterThan(100);
    expect(Math.min(...lumaOf(crop(result, 518, 447, 47, 1)))).toBeGreaterThan(120);
    expect(crop(result, 510, 457, 55, 16)).toEqual(crop(source, 510, 457, 55, 16));
    const structure = checkOverlayStructure(source, result, width, height, { colour: 'red' }, null);
    expect(structure.pass).toBe(true);
    expect(structure.damagedEdges).toBeLessThan(50);

    let outsideChanges = 0;
    let alphaChanges = 0;
    let clippedPixels = 0;
    for (let i = 0; i < footprint.length; i++) {
      if (!allowed[i] && source.readUInt32LE(i * 4) !== result.readUInt32LE(i * 4)) outsideChanges++;
      if (result[i * 4 + 3] !== source[i * 4 + 3]) alphaChanges++;
      if (footprint[i] && !allowed[i]) clippedPixels++;
    }
    expect(clippedPixels).toBeGreaterThan(0);
    expect(outsideChanges).toBe(0);
    expect(alphaChanges).toBe(0);
  }, 25_000);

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
