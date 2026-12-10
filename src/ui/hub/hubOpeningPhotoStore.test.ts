// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearHubOpenTransitionFrame, getHubOpenTransitionFrame, setHubOpenTransitionFrame } from '@/lib/shell/hubOpenTransition';
import {
  DEFAULT_EDITOR_CANVAS_EDGES,
  abandonHubOpeningPhoto,
  beginHubOpeningPhoto,
  getEditorCanvasEdges,
  getHubOpeningPhoto,
  hubOpeningPhotoBox,
  hubOpeningPhotoIsPreviewable,
  rememberEditorCanvasEdges,
  resetHubOpeningPhotoForTests,
  settleHubOpeningPhoto,
} from './hubOpeningPhotoStore';

/** Every URL created and not yet revoked: the leak check each case ends on. */
const live = new Set<string>();
let serial = 0;
const { createObjectURL, revokeObjectURL } = URL;

beforeEach(() => {
  live.clear();
  resetHubOpeningPhotoForTests();
  clearHubOpenTransitionFrame();
  URL.createObjectURL = vi.fn(() => { const url = `blob:photo-${String(++serial)}`; live.add(url); return url; });
  URL.revokeObjectURL = vi.fn((url: string) => { live.delete(url); });
});

afterEach(() => {
  clearHubOpenTransitionFrame();
  URL.createObjectURL = createObjectURL;
  URL.revokeObjectURL = revokeObjectURL;
});

const png = (name = 'mug.png') => new File(['png'], name, { type: 'image/png' });

describe('hub opening photo store', () => {
  it('holds one URL and lends it to the stage frame without giving up ownership', () => {
    const token = beginHubOpeningPhoto(png());
    const photo = getHubOpeningPhoto();
    expect(token).not.toBeNull();
    expect(photo).toMatchObject({ token, name: 'mug.png' });
    expect(live).toEqual(new Set([photo!.url]));
    expect(getHubOpenTransitionFrame()).toEqual({ src: photo!.url, width: 0, height: 0 });
  });

  it('revokes the URL and takes back the stage frame when the open fails or is refused', () => {
    const token = beginHubOpeningPhoto(png());
    settleHubOpeningPhoto(token, false);
    expect(getHubOpeningPhoto()).toBeNull();
    expect(getHubOpenTransitionFrame()).toBeNull();
    expect(live.size).toBe(0);
  });

  it('hands the URL to the stage on success, which revokes it after the first painted frame', () => {
    const token = beginHubOpeningPhoto(png());
    const url = getHubOpeningPhoto()!.url;
    settleHubOpeningPhoto(token, true);
    expect(getHubOpeningPhoto()).toBeNull();
    // Still alive: the stage is drawing it until the compositor presents.
    expect(live).toEqual(new Set([url]));
    expect(getHubOpenTransitionFrame()).toMatchObject({ src: url, revokeOnClear: true });
    clearHubOpenTransitionFrame();
    expect(live.size).toBe(0);
  });

  it('revokes at once on success when the stage already painted and let go of the frame', () => {
    const token = beginHubOpeningPhoto(png());
    clearHubOpenTransitionFrame();
    settleHubOpeningPhoto(token, true);
    expect(live.size).toBe(0);
  });

  it('never revokes a frame another open put on the stage', () => {
    const token = beginHubOpeningPhoto(png());
    setHubOpenTransitionFrame({ src: 'blob:someone-else', width: 1, height: 1 });
    settleHubOpeningPhoto(token, false);
    expect(live.size).toBe(0);
    expect(getHubOpenTransitionFrame()?.src).toBe('blob:someone-else');
  });

  it('releases the first photo when a second replaces it, and ignores the stale settle', () => {
    const first = beginHubOpeningPhoto(png('a.png'));
    const second = beginHubOpeningPhoto(png('b.png'));
    const url = getHubOpeningPhoto()!.url;
    expect(live).toEqual(new Set([url]));
    settleHubOpeningPhoto(first, false);
    expect(getHubOpeningPhoto()?.token).toBe(second);
    settleHubOpeningPhoto(second, false);
    expect(live.size).toBe(0);
  });

  it('drops a photo the browser could not draw', () => {
    const token = beginHubOpeningPhoto(png())!;
    abandonHubOpeningPhoto(token);
    expect(getHubOpeningPhoto()).toBeNull();
    expect(getHubOpenTransitionFrame()).toBeNull();
    expect(live.size).toBe(0);
    settleHubOpeningPhoto(token, true);
    expect(live.size).toBe(0);
  });

  it('creates nothing for formats an <img> cannot show', () => {
    for (const file of [
      new File(['x'], 'shot.heic', { type: 'image/heic' }),
      new File(['x'], 'scan.tif', { type: 'image/tiff' }),
      new File(['x'], 'poster.psd', { type: '' }),
      new File(['x'], 'folder', { type: '' }),
    ]) expect(beginHubOpeningPhoto(file)).toBeNull();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    expect(getHubOpeningPhoto()).toBeNull();
    expect(hubOpeningPhotoIsPreviewable({ name: 'photo.JPG', type: '' })).toBe(true);
  });
});

describe('where the opening photo sits', () => {
  it('matches the editor first fitted frame on the default desktop layout', () => {
    // The editor's canvas box at 1440×900 is (52, 113, 972 × 760); its first fit keeps 56 px inside it.
    expect(hubOpeningPhotoBox(1440, 900)).toEqual({ left: 108, top: 169, width: 860, height: 648 });
    expect(hubOpeningPhotoBox(1280, 720)).toEqual({ left: 108, top: 169, width: 700, height: 468 });
  });

  it('follows the measured layout after an open and ignores a collapsed box', () => {
    rememberEditorCanvasEdges({ left: 88, top: 113, right: 1000, bottom: 873 }, 1440, 900);
    expect(getEditorCanvasEdges()).toEqual({ left: 88, top: 113, right: 440, bottom: 27 });
    expect(hubOpeningPhotoBox(1440, 900)).toEqual({ left: 144, top: 169, width: 800, height: 648 });
    rememberEditorCanvasEdges({ left: 0, top: 0, right: 10, bottom: 10 }, 1440, 900);
    expect(getEditorCanvasEdges()).toEqual({ left: 88, top: 113, right: 440, bottom: 27 });
    resetHubOpeningPhotoForTests();
    expect(getEditorCanvasEdges()).toBe(DEFAULT_EDITOR_CANVAS_EDGES);
  });

  it("uses the last session's measured layout for the first open, and the default when the stored box is unreadable", () => {
    rememberEditorCanvasEdges({ left: 88, top: 113, right: 1000, bottom: 873 }, 1440, 900);
    const stored = localStorage.getItem('gimpshop:hubOpeningCanvasEdges');
    resetHubOpeningPhotoForTests();
    localStorage.setItem('gimpshop:hubOpeningCanvasEdges', stored!);
    expect(getEditorCanvasEdges()).toEqual({ left: 88, top: 113, right: 440, bottom: 27 });
    resetHubOpeningPhotoForTests();
    localStorage.setItem('gimpshop:hubOpeningCanvasEdges', '{"left":-4,"top":113}');
    expect(getEditorCanvasEdges()).toBe(DEFAULT_EDITOR_CANVAS_EDGES);
  });
});
