import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { checkOverlayStructure, evaluateOverlayStructure } from '@/lib/automation/generalImage/overlayStructureGate';
import { overlayStrokeFootprint } from '@/lib/automation/generalImage/overlayStrokeFootprint';
import { prepareGeneralImageProgram } from './pythonPreludes';

const readPhoto = (task: string, name: string) =>
  PNG.sync.read(readFileSync(new URL(`./__fixtures__/overlay-structure/${task}/${name}.png`, import.meta.url)));

function recoverMailbox(photo: PNG, footprint: Buffer, allowed = footprint): Buffer {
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
  return execFileSync('python3', ['-I', '-c', program.program, String(photo.width), String(photo.height)], {
    input: Buffer.concat([photo.data, footprint, allowed]),
    maxBuffer: photo.data.length + 1024,
    timeout: 20_000,
    env: { ...process.env, OPENBLAS_NUM_THREADS: '1', OMP_NUM_THREADS: '1' },
  });
}

function expectPixelLocks(source: Buffer, candidate: Buffer, allowed: Uint8Array): void {
  expect(candidate.length).toBe(source.length);
  let outsideChanges = 0;
  let alphaChanges = 0;
  for (let i = 0; i < allowed.length; i++) {
    if (!allowed[i] && source.readUInt32LE(i * 4) !== candidate.readUInt32LE(i * 4)) outsideChanges++;
    if (candidate[i * 4 + 3] !== source[i * 4 + 3]) alphaChanges++;
  }
  expect(outsideChanges).toBe(0);
  expect(alphaChanges).toBe(0);
}

describe('overlay structure delivery check', () => {
  it.each([
    [147, 147, 147, 255],
    [136, 111, 108, 255],
  ])('locates introduced luminance or chroma edges under the old text after the coarse check passes', (...markedPixel) => {
    const width = 48, height = 48;
    const source = new Uint8Array(width * height * 4);
    const result = source.slice();
    const core = new Uint8Array(width * height).fill(255);
    const clean = [112, 112, 112, 255];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        source.set([180, 90, 85, 255], (y * width + x) * 4);
        result.set(x % 4 < 2 ? clean : markedPixel, (y * width + x) * 4);
      }
    }
    expect(evaluateOverlayStructure(source, result, width, height, core, core, true)).toMatchObject({
      pass: true, detailConcern: { kind: 'overlay-artifacts', rect: { width: 24, height: 24 } },
    });
    const preserved = result.map((_, offset) => clean[offset % 4]!);
    expect(evaluateOverlayStructure(source, preserved, width, height, core, core, true)).not.toHaveProperty('detailConcern');
  });
  it.each(['T3-mailbox-text-02', 'T4-mailbox-text-04', 'T5-mailbox-text-39'])('preserves the observed pass and rejects the redraw on %s', task => {
    const read = (name: string) => readPhoto(task, name);
    const { data: source, width, height } = read('source');
    const check = (name: string) => checkOverlayStructure(source, read(name).data, width, height, { colour: 'red', inspectDetail: true }, null);
    expect(check('gemini-pass').pass).toBe(true);
    expect(check('gemini-pass')).not.toHaveProperty('detailConcern');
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
    const photo = readPhoto('T3-mailbox-text-02', 'source');
    const { data: source, width, height } = photo;
    const footprint = Buffer.from(overlayStrokeFootprint(source, width, height, 'red')!.alpha);
    const allowed = Buffer.from(footprint);
    for (let y = 285; y < 290; y++) allowed.fill(0, y * width + 490, y * width + 495);
    const result = recoverMailbox(photo, footprint, allowed);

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
    // These samples cover pale letter rims below the slot and false dark dashes below the lower seam.
    expect(lumaOf(crop(result, 425, 374, 200, 73)).filter(tone => tone > 250).length).toBeLessThan(210);
    expect(lumaOf(crop(result, 540, 567, 13, 5)).filter(tone => tone < 205).length).toBeLessThan(7);
    const structure = checkOverlayStructure(source, result, width, height, { colour: 'red' }, null);
    expect(structure.pass).toBe(true);
    expect(structure.damagedEdges).toBeLessThan(50);

    expect(footprint.some((value, i) => value > 0 && allowed[i] === 0)).toBe(true);
    expectPixelLocks(source, result, allowed);
  }, 25_000);

  // The structure count treats a few neutral JPEG spikes in the white backdrop as edges.
  it.each([
    {
      task: 'T3-mailbox-text-02',
      maxDamagedEdges: 10,
      white: [[298, 566], [305, 580]] as readonly (readonly [number, number])[],
      crops: [
        { label: 'rivets-and-plate-seam', rect: [448, 407, 503, 446] as const, spikeThreshold: 12, maxSpikes: 170 },
        { label: 'doors-1-and-2', rect: [410, 205, 680, 385] as const, spikeThreshold: 10, maxSpikes: 2660 },
        { label: 'slot-plate-and-rivets', rect: [420, 336, 680, 499] as const, spikeThreshold: 10, maxSpikes: 3250 },
        { label: 'doors-3-and-4-seam', rect: [410, 485, 679, 650] as const, spikeThreshold: 10, maxSpikes: 2600 },
      ],
      rivetCheck: { rect: [436, 442, 452, 458] as const, minRange: 80 },
    },
    {
      task: 'T4-mailbox-text-04',
      maxDamagedEdges: 37,
      white: [[708, 336]] as readonly (readonly [number, number])[],
      crops: [
        { label: 'slot-plate-strip', rect: [525, 369, 605, 395] as const, spikeThreshold: 6, maxSpikes: 280 },
        { label: 'door-3-slot-and-plate', rect: [426, 209, 626, 429] as const, spikeThreshold: 10, maxSpikes: 860 },
        { label: 'door-1p-lock-and-hinge', rect: [429, 407, 624, 583] as const, spikeThreshold: 10, maxSpikes: 840 },
        { label: 'left-white-silhouette', rect: [135, 520, 405, 790] as const, spikeThreshold: 10, maxSpikes: 5 },
        { label: 'right-trim-and-white', rect: [600, 175, 880, 425] as const, spikeThreshold: 10, maxSpikes: 105 },
      ],
      rivetCheck: null,
    },
    {
      task: 'T5-mailbox-text-39',
      maxDamagedEdges: 120,
      white: [[842, 270], [808, 319]] as readonly (readonly [number, number])[],
      crops: [
        { label: 'slot-hinge-strip', rect: [667, 342, 733, 369] as const, spikeThreshold: 12, maxSpikes: 65 },
        { label: 'slot-plate-and-rivets', rect: [538, 286, 750, 445] as const, spikeThreshold: 10, maxSpikes: 4050 },
        { label: 'door-1p-and-right-edge', rect: [356, 358, 571, 663] as const, spikeThreshold: 10, maxSpikes: 2120 },
        { label: 'door-4p-top-hinge', rect: [612, 443, 748, 643] as const, spikeThreshold: 10, maxSpikes: 45 },
        { label: 'doors-2p-and-5p', rect: [350, 642, 750, 907] as const, spikeThreshold: 10, maxSpikes: 375 },
        { label: 'left-white-and-frame', rect: [135, 520, 385, 790] as const, spikeThreshold: 10, maxSpikes: 1380 },
      ],
      rivetCheck: null,
    },
  ])('cleans the slot, plate, locks, rivets, seams and white margin on $task', ({ task, crops, maxDamagedEdges, white, rivetCheck }) => {
    const photo = readPhoto(task, 'source');
    const { data: source, width, height } = photo;
    const footprint = Buffer.from(overlayStrokeFootprint(source, width, height, 'red')!.alpha);
    const candidate = recoverMailbox(photo, footprint);
    const luma = (i: number) => (299 * candidate[i * 4]! + 587 * candidate[i * 4 + 1]! + 114 * candidate[i * 4 + 2]!) / 1000;
    for (const { rect, spikeThreshold, maxSpikes } of crops) {
      const [left, top, right, bottom] = rect;
      let spikes = 0;
      for (let y = top + 1; y < bottom - 1; y++) {
        for (let x = left + 1; x < right - 1; x++) {
          const i = y * width + x;
          const neighbours = [luma(i - 1), luma(i + 1), luma(i - width), luma(i + width)].sort((a, b) => a - b);
          const median = (neighbours[1]! + neighbours[2]!) / 2;
          if (footprint[i] && Math.abs(luma(i) - median) > spikeThreshold) spikes++;
        }
      }
      expect(spikes).toBeLessThanOrEqual(maxSpikes);
    }
    if (rivetCheck) {
      const [left, top, right, bottom] = rivetCheck.rect;
      let minL = 255;
      let maxL = 0;
      for (let y = top; y < bottom; y++) {
        for (let x = left; x < right; x++) {
          const tone = luma(y * width + x);
          if (tone < minL) minL = tone;
          if (tone > maxL) maxL = tone;
        }
      }
      expect(maxL - minL).toBeGreaterThanOrEqual(rivetCheck.minRange);
    }
    for (const [x, y] of white) {
      const i = y * width + x;
      expect(footprint[i]).toBeGreaterThan(0);
      expect(candidate.readUInt32LE(i * 4)).toBe(0xffffffff);
    }
    const structure = checkOverlayStructure(source, candidate, width, height, { colour: 'red' }, null);
    expect(structure.pass).toBe(true);
    expect(structure.damagedEdges).toBeLessThanOrEqual(maxDamagedEdges);
    expectPixelLocks(source, candidate, footprint);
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

  it('admits clean removal of neutral margin captions while rejecting moved product seams or altered plates', () => {
    const width = 180;
    const height = 120;
    const makeScene = (opts: { caption: boolean; seamX: number; plateStep: number; cutProduct?: boolean }) => {
      const rgba = new Uint8Array(width * height * 4).fill(255);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const off = (y * width + x) * 4;
          // Product body on the right half (neutral gray door with a dark seam and label plate)
          if (x >= 90 && x < 165 && y >= 15 && y < 105) {
            let tone = 172;
            if (x >= opts.seamX && x < opts.seamX + 2) tone = 42;
            if (x >= 112 && x < 148 && y >= 45 && y < 70) tone = x % opts.plateStep === 0 ? 25 : 232;
            rgba.fill(tone, off, off + 3);
          }
          // Neutral gray margin caption in the white left margin (no colour word)
          if (opts.caption && x >= 16 && x < 64 && y >= 24 && y < 56 && ((x - 16) % 4 < 2 || (y - 24) % 8 < 2)) {
            rgba.fill(118, off, off + 3);
          }
          // Optional accidental cut into the product body filled with white
          if (opts.cutProduct && x >= 88 && x < 110 && y >= 20 && y < 50) {
            rgba.fill(255, off, off + 3);
          }
        }
      }
      return rgba;
    };
    const source = makeScene({ caption: true, seamX: 105, plateStep: 4 });
    const cleanMarginRemoval = makeScene({ caption: false, seamX: 105, plateStep: 4 });
    const movedSeam = makeScene({ caption: false, seamX: 109, plateStep: 4 });
    const alteredPlate = makeScene({ caption: false, seamX: 105, plateStep: 7 });
    const cutIntoProduct = makeScene({ caption: false, seamX: 105, plateStep: 4, cutProduct: true });

    // Unmasked Turn-1 clean-sample fill on the uniform white margin passes.
    expect(checkOverlayStructure(source, cleanMarginRemoval, width, height, { colour: null }, null).pass).toBe(true);
    // Any moved seam, altered plate, or cut touching the product still fails without a mask.
    expect(checkOverlayStructure(source, movedSeam, width, height, { colour: null }, null).pass).toBe(false);
    expect(checkOverlayStructure(source, alteredPlate, width, height, { colour: null }, null).pass).toBe(false);
    expect(checkOverlayStructure(source, cutIntoProduct, width, height, { colour: null }, null).pass).toBe(false);

    // Bounded admitted permission mask (e.g. target region) allows edits strictly inside the caption box
    // while still failing a moved seam outside it.
    const captionPermission = new Uint8Array(width * height * 4);
    for (let y = 20; y < 60; y++) {
      for (let x = 12; x < 68; x++) captionPermission[(y * width + x) * 4 + 3] = 255;
    }
    expect(checkOverlayStructure(source, cleanMarginRemoval, width, height, { colour: null }, captionPermission).pass).toBe(true);
    expect(checkOverlayStructure(source, movedSeam, width, height, { colour: null }, captionPermission).pass).toBe(false);
  });
});
