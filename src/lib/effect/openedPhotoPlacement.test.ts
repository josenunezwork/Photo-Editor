import { describe, expect, it } from 'vitest';

import { publishPointMove, tiePointMove } from '@/lib/document/canvasPointMoves';
import { followPixelMoves, layingPixelsAnew, noteLayerCopy } from '@/lib/document/layerPixelRecord';
import { layerPixelStory } from '@/lib/document/layerPixelStory';
import type { Point, Size } from '@/model/types';
import { createHistoryState, type Command } from '@/state/history';

import { openedPhotoPlacement } from './openedPhotoPlacement';

function step(from?: Size, outputSize?: Size, mapPoint?: (point: Point) => Point): Command {
  const command: Command = { label: 'Step', do: () => undefined, undo: () => undefined };
  if (from && outputSize && mapPoint) {
    publishPointMove({ expectedDocument: { width: from.w, height: from.h } as never, outputSize, mapPoint, operation: { kind: 'rotate-180' }, resourceEntries: [],
      selectionOperation: { kind: 'rotate-180' }, moveSavedSelections: () => [] }, () => { tiePointMove(command); });
  }
  return command;
}

const photo = { w: 400, h: 300 };
const crop = step(photo, { w: 200, h: 100 }, ({ x, y }) => ({ x: x - 50, y: y - 20 }));
const turn = step({ w: 200, h: 100 }, { w: 100, h: 200 }, ({ x, y }) => ({ x: 100 - y, y: x }));

describe('where the opened photo lies in the document now', () => {
  it('follows a crop and then a turn, with paint steps in between', () => {
    const place = openedPhotoPlacement(photo, { w: 100, h: 200 }, [step(), crop, step(), turn]);
    expect(place({ x: 50, y: 20 })).toEqual({ x: 100, y: 0 });
    expect(place({ x: 250, y: 120 })).toEqual({ x: 0, y: 200 });
  });

  it('stays where it was when nothing moved it, or when the crop was undone', () => {
    expect(openedPhotoPlacement(photo, photo, [step()])({ x: 7, y: 9 })).toEqual({ x: 7, y: 9 });
  });

  it('fits the whole photo in when a step did not say how it moved the picture', () => {
    const place = openedPhotoPlacement(photo, { w: 100, h: 200 }, [turn]);
    expect(place({ x: 0, y: 0 })).toEqual({ x: 0, y: 62.5 });
    expect(place({ x: 400, y: 300 })).toEqual({ x: 100, y: 137.5 });
  });
});

it('the History Brush counts a flip while it is done: not when undone, but still when it is too old for History', () => {
  const history = (undoStack: Command[], redoStack: Command[] = []) => ({ ...createHistoryState(), undoStack, redoStack });
  const flip = step();
  const flips = (layerId: string) => layerPixelStory('doc', layerId).moves.length;
  layingPixelsAnew(new Map([['photo', { kind: 'mirror' as const, horizontal: true, vertical: false, within: null }]]), () => {
    followPixelMoves('doc', history([]), history([flip]));
  })();
  noteLayerCopy('doc', 'photo', 'copy');
  followPixelMoves('doc', history([flip]), history([], [flip]));
  expect(flips('photo')).toBe(0);
  followPixelMoves('doc', history([], [flip]), history([flip]));
  followPixelMoves('doc', history([flip]), history([step()]));
  expect([flips('photo'), flips('copy')]).toEqual([1, 1]);
});
