import { describe, expect, it } from 'vitest';

import {
  PEN_CLOSE_DISTANCE,
  penAnchorWithSymmetricHandles,
  penAnchorsClose,
  penCloseDistance,
  penDraftCanClose,
  penCloseCue,
  penDraftSummary,
  penNextSegment,
  penPathFillShows,
  penDraftToVectorPath,
} from './penDraft';

describe('penAnchorsClose', () => {
  it('accepts a click inside the close radius and rejects one outside it', () => {
    const anchor = { x: 100, y: 100 };

    expect(penAnchorsClose(anchor, { x: 100, y: 100 })).toBe(true);
    expect(penAnchorsClose(anchor, { x: 102, y: 102 })).toBe(true);
    expect(penAnchorsClose(anchor, { x: 100 + PEN_CLOSE_DISTANCE, y: 100 })).toBe(true);
    expect(penAnchorsClose(anchor, { x: 105, y: 100 })).toBe(false);
  });

  it('honors an explicit radius', () => {
    expect(penAnchorsClose({ x: 0, y: 0 }, { x: 0, y: 9 }, 10)).toBe(true);
    expect(penAnchorsClose({ x: 0, y: 0 }, { x: 0, y: 11 }, 10)).toBe(false);
  });
});

describe('penAnchorWithSymmetricHandles', () => {
  it('mirrors the outgoing handle through the anchor', () => {
    const smooth = penAnchorWithSymmetricHandles({ x: 50, y: 50 }, { x: 70, y: 40 });

    expect(smooth.hOut).toEqual({ x: 70, y: 40 });
    expect(smooth.hIn).toEqual({ x: 30, y: 60 });
    expect(smooth.x).toBe(50);
    expect(smooth.y).toBe(50);
  });

  it('leaves a click that never moved as a corner point', () => {
    const corner = penAnchorWithSymmetricHandles({ x: 12, y: 8 }, { x: 12.4, y: 8.2 });

    expect(corner.hIn).toBeUndefined();
    expect(corner.hOut).toBeUndefined();
  });

  it('drops handles again when a smooth anchor is dragged back onto itself', () => {
    const smooth = penAnchorWithSymmetricHandles({ x: 5, y: 5 }, { x: 25, y: 5 });
    const flattened = penAnchorWithSymmetricHandles(smooth, { x: 5, y: 5 });

    expect(smooth.hOut).toBeDefined();
    expect(flattened.hIn).toBeUndefined();
    expect(flattened.hOut).toBeUndefined();
  });
});

describe('penDraftToVectorPath', () => {
  it('refuses a draft with fewer than two anchors', () => {
    expect(penDraftToVectorPath([], false)).toBeNull();
    expect(penDraftToVectorPath([{ x: 1, y: 1 }], false)).toBeNull();
  });

  it('builds an open subpath from two corner anchors', () => {
    const path = penDraftToVectorPath([{ x: 0, y: 0 }, { x: 10, y: 10 }], false);

    expect(path).toEqual({
      subpaths: [{ closed: false, anchors: [{ x: 0, y: 0 }, { x: 10, y: 10 }] }],
    });
  });

  it('keeps a two-anchor draft open even when the caller asked to close it', () => {
    // Two anchors cannot enclose an area; closing would draw a degenerate loop.
    const path = penDraftToVectorPath([{ x: 0, y: 0 }, { x: 10, y: 0 }], true);

    expect(path?.subpaths[0]?.closed).toBe(false);
  });

  it('closes a three-anchor draft and preserves handles', () => {
    const path = penDraftToVectorPath(
      [
        { x: 0, y: 0, hOut: { x: 5, y: 0 } },
        { x: 10, y: 0, hIn: { x: 6, y: 0 } },
        { x: 10, y: 10 },
      ],
      true,
    );

    expect(path?.subpaths[0]?.closed).toBe(true);
    expect(path?.subpaths[0]?.anchors[0]?.hOut).toEqual({ x: 5, y: 0 });
    expect(path?.subpaths[0]?.anchors[1]?.hIn).toEqual({ x: 6, y: 0 });
    expect(path?.subpaths[0]?.anchors[2]?.hIn).toBeUndefined();
  });

  it('copies handle points rather than aliasing the draft', () => {
    const handle = { x: 5, y: 0 };
    const path = penDraftToVectorPath([{ x: 0, y: 0, hOut: handle }, { x: 10, y: 0 }], false);

    expect(path?.subpaths[0]?.anchors[0]?.hOut).not.toBe(handle);
    expect(path?.subpaths[0]?.anchors[0]?.hOut).toEqual(handle);
  });
});

describe('penCloseCue', () => {
  const draft = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }];

  it('says what the click will do, and only on the first anchor', () => {
    expect(penCloseCue(draft, { x: 2, y: 2 }, 1)).toBe('Click to close');
    expect(penCloseCue(draft.slice(0, 2), { x: 2, y: 2 }, 1)).toBe('Click to finish');
    expect(penCloseCue(draft, { x: 40, y: 0 }, 1)).toBeNull();
    expect(penCloseCue(draft.slice(0, 1), { x: 0, y: 0 }, 1)).toBeNull();
  });
});

describe('penNextSegment', () => {
  const curve = { x: 100, y: 0, hIn: { x: 80, y: 0 }, hOut: { x: 120, y: 0 } };
  const draft = [{ x: 0, y: 0, hIn: { x: -10, y: 5 } }, { x: 0, y: 100 }, curve];

  it('leaves along the last handle and ends at the pointer', () => {
    expect(penNextSegment(draft, { x: 200, y: 50 }, 1)?.subpaths).toEqual([
      { closed: false, anchors: [curve, { x: 200, y: 50 }] },
    ]);
  });

  it('lands on the first anchor, with its handle, when a click there would close the path', () => {
    expect(penNextSegment(draft, { x: 3, y: 2 }, 1)?.subpaths[0]?.anchors[1]).toEqual(draft[0]);
    // Two anchors only finish an open path, so nothing is drawn back to the start.
    expect(penNextSegment(draft.slice(0, 2), { x: 3, y: 2 }, 1)?.subpaths[0]?.anchors[1]).toEqual({ x: 3, y: 2 });
  });

  it('has nothing to show before the first anchor or without a pointer', () => {
    expect(penNextSegment([], { x: 1, y: 1 }, 1)).toBeNull();
    expect(penNextSegment(draft, null, 1)).toBeNull();
  });
});

describe('penDraftSummary', () => {
  it('reads naturally for one and many anchors', () => {
    expect(penDraftSummary(1, false)).toBe('1 anchor · open');
    expect(penDraftSummary(4, false)).toBe('4 anchors · open');
    expect(penDraftSummary(4, true)).toBe('4 anchors · closed');
  });
});

describe('pen close target in screen pixels (hx-vectoredit)', () => {
  const three = [{ x: 0, y: 0 }, { x: 400, y: 0 }, { x: 400, y: 300 }];

  it('keeps the close radius at 7 screen pixels at any zoom', () => {
    expect(penCloseDistance(0.25)).toBe(28);
    expect(penCloseDistance(2)).toBe(3.5);
  });

  it('closes 6 screen px from the first anchor at 25% zoom and not at 8', () => {
    expect(penDraftCanClose(three, { x: 24, y: 0 }, 0.25)).toBe(true);
    expect(penDraftCanClose(three, { x: 32, y: 0 }, 0.25)).toBe(false);
    expect(penDraftCanClose(three, null, 0.25)).toBe(false);
    expect(penDraftCanClose(three.slice(0, 1), { x: 0, y: 0 }, 1)).toBe(false);
  });

  it('shows a fill on any path with an inside, open or closed, and never on a straight line', () => {
    const fillShows = (anchors: Parameters<typeof penDraftToVectorPath>[0], closed: boolean) => {
      const path = penDraftToVectorPath(anchors, closed);
      return path && penPathFillShows(path);
    };
    expect(fillShows(three.slice(0, 2), true)).toBe(false);
    expect(fillShows([{ x: 0, y: 0 }, { x: 5, y: 5 }, { x: 10, y: 10 }], false)).toBe(false);
    expect(fillShows(three, true)).toBe(true);
    expect(fillShows(three, false)).toBe(true);
    expect(fillShows([{ x: 0, y: 0, hOut: { x: 5, y: 20 } }, { x: 10, y: 0 }], false)).toBe(true);
  });
});
