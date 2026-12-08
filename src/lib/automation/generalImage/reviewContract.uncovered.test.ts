import { expect, it } from 'vitest';
import type { Raster, ReviewOverview } from './layerProgramTypes';
import { buildReviewPromptPayload, REVIEW_UNCOVERED_LISTED, uncoveredChangesLine } from './reviewContract';

const raster = (width: number, height: number): Raster => ({ width, height, data: new Uint8Array(width * height * 4) });
const overview: ReviewOverview = { before: raster(1000, 500), after: raster(1000, 500), maxEdge: 1024, aligned: true };
const intent = [{ id: 'i-l1', layerId: 'l1', say: 'Remove the cable.' }];

it('names the changed regions no crop shows at 1:1 in the review text, largest first', () => {
  const uncovered = [
    { roi: { x: 0, y: 0, width: 100, height: 50 }, changedPixels: 40 },
    { roi: { x: 500, y: 250, width: 100, height: 100 }, changedPixels: 900 },
  ];
  const payload = buildReviewPromptPayload({ ...overview, uncovered } as ReviewOverview, [], intent);
  const line = 'Changed regions no attached crop shows at 1:1 (check them on overview-after): 5000,5000,6000,7000 (900 px); 0,0,1000,1000 (40 px).';
  expect(payload.instructions.split('\n')).toContain(line);
});

it('lists at most six regions and counts the rest', () => {
  const uncovered = Array.from({ length: 9 }, (_, index) => ({ roi: { x: index * 100, y: 0, width: 50, height: 50 }, changedPixels: 100 - index }));
  const line = uncoveredChangesLine({ ...overview, uncovered })!;
  expect(line.split(';')).toHaveLength(REVIEW_UNCOVERED_LISTED + 1);
  expect(line).toMatch(/; and 3 more\.$/u);
});

it('leaves the review text unchanged without uncovered regions', () => {
  const plain = buildReviewPromptPayload(overview, [], intent);
  expect(buildReviewPromptPayload({ ...overview, uncovered: [] } as ReviewOverview, [], intent).instructions).toBe(plain.instructions);
  expect(plain.instructions).not.toContain('Changed regions no attached crop');
});
