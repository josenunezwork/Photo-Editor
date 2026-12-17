import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { createSelectionFromMask } from '@/model/Selection';

import {
  circleItAcceptedSelection,
  circleItFeatherPx,
  circleItPreviewSelectionV1,
} from './circleItCandidateModel';

const WIDTH = 40;
const HEIGHT = 40;

function rectAlpha8(x0: number, y0: number, x1: number, y1: number): Uint8Array {
  const plane = new Uint8Array(WIDTH * HEIGHT);
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) plane[y * WIDTH + x] = 255;
  return plane;
}

function rectSelection(x0: number, y0: number, x1: number, y1: number) {
  const coverage = new Float32Array(WIDTH * HEIGHT);
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) coverage[y * WIDTH + x] = 1;
  return createSelectionFromMask(WIDTH, HEIGHT, coverage);
}

describe('ring accept honours the options bar selection mode', () => {
  // Live: x 0..20. Accepted ring: x 10..30. Same rows 5..15.
  const live = rectSelection(0, 5, 20, 15);
  const accepted = rectSelection(10, 5, 30, 15);

  it('add unions the ring with the live selection', () => {
    expect(circleItAcceptedSelection(live, accepted, 'add', WIDTH, HEIGHT)?.bounds).toEqual({ x: 0, y: 5, w: 30, h: 10 });
  });

  it('subtract removes the ring from the live selection', () => {
    expect(circleItAcceptedSelection(live, accepted, 'subtract', WIDTH, HEIGHT)?.bounds).toEqual({ x: 0, y: 5, w: 10, h: 10 });
  });

  it('intersect keeps only the overlap', () => {
    expect(circleItAcceptedSelection(live, accepted, 'intersect', WIDTH, HEIGHT)?.bounds).toEqual({ x: 10, y: 5, w: 10, h: 10 });
  });

  it('replace keeps the ring alone', () => {
    expect(circleItAcceptedSelection(live, accepted, 'replace', WIDTH, HEIGHT)?.bounds).toEqual({ x: 10, y: 5, w: 20, h: 10 });
  });
});

describe('ring accept honours the options bar Feather', () => {
  const ring = rectAlpha8(10, 10, 30, 30);

  it('a Feather of 10 widens the soft edge past the reviewed default', () => {
    const reviewed = circleItPreviewSelectionV1({ ring, width: WIDTH, height: HEIGHT });
    const feathered = circleItPreviewSelectionV1({ ring, width: WIDTH, height: HEIGHT, featherPx: circleItFeatherPx(10) });
    expect(circleItFeatherPx(10)).toBe(10);
    expect(reviewed && feathered).toBeTruthy();
    // Five pixels outside the ring: the reviewed 1 px edge never reaches it, a 10 px feather does.
    const probe = 20 * WIDTH + 5;
    expect(reviewed!.data[probe]).toBe(0);
    expect(feathered!.data[probe]).toBeGreaterThan(0);
  });

  it('a Feather of 0 keeps the reviewed default byte for byte', () => {
    expect(circleItFeatherPx(0)).toBeUndefined();
    const reviewed = circleItPreviewSelectionV1({ ring, width: WIDTH, height: HEIGHT });
    const zero = circleItPreviewSelectionV1({ ring, width: WIDTH, height: HEIGHT, featherPx: circleItFeatherPx(0) });
    expect(Array.from(zero!.data)).toEqual(Array.from(reviewed!.data));
  });
});

describe('wiring: the Canvas publish and the host pass mode and Feather through', () => {
  const canvasSource = readFileSync(resolve(__dirname, '../CanvasView.tsx'), 'utf8');
  const hostSource = readFileSync(resolve(__dirname, './CircleItCandidateHost.tsx'), 'utf8');

  it('publishCircleItSelection combines through applySelection after its refusals', () => {
    const start = canvasSource.indexOf('const publishCircleItSelection = useCallback(');
    expect(start).toBeGreaterThan(-1);
    const body = canvasSource.slice(start, canvasSource.indexOf('}, [circleItRegion', start));
    expect(body).not.toContain('setSelectionDirect');
    expect(body).toContain('applySelection(selection, mode, label)');
    expect(body).toContain('state.toolOptions.selectionMode');
    expect(body.indexOf('assertDocumentTransitionIdle()')).toBeGreaterThan(-1);
    expect(body.indexOf('assertDocumentTransitionIdle()')).toBeLessThan(body.indexOf('applySelection('));
    expect(body).toContain('live !== circleItRegion?.document');
  });

  it('the review mount hands the options bar Feather to the host', () => {
    expect(canvasSource).toContain('featherRadius={toolOptions.featherRadius}');
    expect(canvasSource).toContain('featherRadius={props.featherRadius}');
  });

  it('both host preview calls carry the Feather', () => {
    const calls = hostSource.match(/circleItPreviewSelectionV1\(\{[^}]*\}\)/g) ?? [];
    expect(calls).toHaveLength(2);
    for (const call of calls) expect(call).toContain('featherPx');
  });
});
