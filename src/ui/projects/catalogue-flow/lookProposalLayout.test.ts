import { expect, it } from 'vitest';
import {
  LEFT_ALONE_LINE_HEIGHT, LOOK_FRAME_EDGE_CSS, LOOK_STRIP_MAX_HEIGHT_CSS, lookProposalLayout, PROJECT_GRID_DEFAULT_ROW,
} from './lookProposalLayout';

it('keeps the strip to 208 px in a 720 px window and 248 px at 900 px', () => {
  expect(lookProposalLayout({ width: 1280, height: 720 })).toMatchObject({ frameEdge: 108, panelHeight: 208 });
  expect(lookProposalLayout({ width: 1440, height: 900 })).toMatchObject({ frameEdge: 132, panelHeight: 248 });
});

it('leaves at least one whole row of photos (tile and caption) above the fold at both desktop sizes', () => {
  for (const viewport of [{ width: 1280, height: 720 }, { width: 1440, height: 900 }]) {
    expect(lookProposalLayout(viewport).roomForPhotos).toBeGreaterThanOrEqual(PROJECT_GRID_DEFAULT_ROW);
  }
});

it('never lets the frames or the strip leave their limits in a very short or very tall window', () => {
  expect(lookProposalLayout({ width: 1024, height: 480 })).toMatchObject({ frameEdge: 88, panelHeight: 208 });
  expect(lookProposalLayout({ width: 2560, height: 1440 })).toMatchObject({ frameEdge: 132, panelHeight: 248 });
  expect(lookProposalLayout({ width: 1280, height: 810 }).panelHeight).toBe(228);
});

it('gives the panel the same limits as CSS', () => {
  expect(LOOK_FRAME_EDGE_CSS).toBe('clamp(88px, 15vh, 132px)');
  expect(LOOK_STRIP_MAX_HEIGHT_CSS).toBe('calc(clamp(208px, 208px + (100vh - 720px) * 0.2222, 248px) - 16px)');
});

it('still leaves one whole row of photos with the 28 px left-alone line under the strip', () => {
  expect(LEFT_ALONE_LINE_HEIGHT).toBe(28);
  const short = lookProposalLayout({ width: 1280, height: 720 }, { leftAloneLine: true });
  expect(short.roomForPhotos).toBe(176);
  expect(short.roomForPhotos).toBeGreaterThanOrEqual(PROJECT_GRID_DEFAULT_ROW);
  expect(lookProposalLayout({ width: 1440, height: 900 }, { leftAloneLine: true }).roomForPhotos).toBe(316);
  // The line takes room only while it shows, and never changes the strip itself.
  expect(lookProposalLayout({ width: 1280, height: 720 }).roomForPhotos).toBe(204);
  expect(lookProposalLayout({ width: 1280, height: 720 }, { leftAloneLine: false }).roomForPhotos).toBe(204);
  expect(short).toMatchObject({ frameEdge: 108, panelHeight: 208 });
});
