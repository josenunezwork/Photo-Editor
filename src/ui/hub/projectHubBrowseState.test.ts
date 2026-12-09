// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  projectHubAnchorProject,
  projectHubRestoreScrollTop,
  projectHubTopAnchor,
  readProjectHubBrowseState,
  rememberProjectHubBrowseState,
  resetProjectHubBrowseState,
} from './projectHubBrowseState';

afterEach(resetProjectHubBrowseState);

describe('the Projects list bookmark', () => {
  it('starts at Updated, every colour, every status and the top, and returns there after a reset', () => {
    expect(readProjectHubBrowseState()).toEqual({
      sortOrder: 'updated', sortOrderChosen: false, colorTags: [], statusKinds: [], anchor: null, scrollTop: 0,
    });
    rememberProjectHubBrowseState({
      sortOrder: 'needs-you', sortOrderChosen: true, colorTags: ['blue'], statusKinds: ['running', 'review'], scrollTop: 420,
      anchor: { projectId: 'p-9', createdAt: 9, offset: -12 },
    });
    expect(readProjectHubBrowseState()).toEqual({
      sortOrder: 'needs-you', sortOrderChosen: true, colorTags: ['blue'], statusKinds: ['running', 'review'], scrollTop: 420,
      anchor: { projectId: 'p-9', createdAt: 9, offset: -12 },
    });
    rememberProjectHubBrowseState({ scrollTop: 30, anchor: null });
    expect(readProjectHubBrowseState()).toMatchObject({
      sortOrder: 'needs-you', sortOrderChosen: true, colorTags: ['blue'], statusKinds: ['running', 'review'], scrollTop: 30, anchor: null,
    });
    resetProjectHubBrowseState();
    expect(readProjectHubBrowseState()).toEqual({
      sortOrder: 'updated', sortOrderChosen: false, colorTags: [], statusKinds: [], anchor: null, scrollTop: 0,
    });
  });

  it('keeps its own copy of the colour tags and status kinds and touches no browser storage', () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const getItem = vi.spyOn(Storage.prototype, 'getItem');
    const tags: ('blue' | 'red')[] = ['blue'];
    const statuses: ('running' | 'review')[] = ['running'];
    rememberProjectHubBrowseState({ colorTags: tags, statusKinds: statuses });
    tags.push('red');
    statuses.push('review');
    expect(readProjectHubBrowseState().colorTags).toEqual(['blue']);
    expect(readProjectHubBrowseState().statusKinds).toEqual(['running']);
    expect(setItem).not.toHaveBeenCalled();
    expect(getItem).not.toHaveBeenCalled();
    setItem.mockRestore();
    getItem.mockRestore();
  });

  it('anchors on the first card still showing below the top edge of the list', () => {
    const cards = [
      { projectId: 'a', createdAt: 1, top: -400, bottom: -180 },
      { projectId: 'b', createdAt: 2, top: -160, bottom: 60 },
      { projectId: 'c', createdAt: 3, top: 80, bottom: 300 },
    ];
    expect(projectHubTopAnchor(cards, 0)).toEqual({ projectId: 'b', createdAt: 2, offset: -160 });
    expect(projectHubTopAnchor(cards, 100)).toEqual({ projectId: 'c', createdAt: 3, offset: -20 });
    expect(projectHubTopAnchor([], 0)).toBeNull();
    expect(projectHubTopAnchor(cards, 900)).toBeNull();
  });

  it('accepts an anchor only for the same project incarnation', () => {
    const anchor = { projectId: 'p', createdAt: 5, offset: 0 };
    expect(projectHubAnchorProject(anchor, [{ id: 'p', createdAt: 5 }])).toBe('p');
    expect(projectHubAnchorProject(anchor, [{ id: 'p', createdAt: 6 }])).toBeNull();
    expect(projectHubAnchorProject(anchor, [{ id: 'q', createdAt: 5 }])).toBeNull();
    expect(projectHubAnchorProject(null, [{ id: 'p', createdAt: 5 }])).toBeNull();
  });

  it('puts the anchor back at its offset and clamps to what the list can scroll', () => {
    const bookmark = { anchor: { projectId: 'p', createdAt: 5, offset: -40 }, scrollTop: 900 };
    expect(projectHubRestoreScrollTop(bookmark, { anchorContentTop: 1200, scrollHeight: 3000, clientHeight: 600 })).toBe(1240);
    // A shorter list after a resize: never past the end.
    expect(projectHubRestoreScrollTop(bookmark, { anchorContentTop: 1200, scrollHeight: 1500, clientHeight: 600 })).toBe(900);
    // The anchor is gone: the saved offset, clamped.
    expect(projectHubRestoreScrollTop(bookmark, { anchorContentTop: null, scrollHeight: 3000, clientHeight: 600 })).toBe(900);
    expect(projectHubRestoreScrollTop(bookmark, { anchorContentTop: null, scrollHeight: 1000, clientHeight: 600 })).toBe(400);
    expect(projectHubRestoreScrollTop(bookmark, { anchorContentTop: null, scrollHeight: 300, clientHeight: 600 })).toBe(0);
    expect(projectHubRestoreScrollTop({ anchor: null, scrollTop: Number.NaN }, { anchorContentTop: null, scrollHeight: 3000, clientHeight: 600 })).toBe(0);
  });
});
