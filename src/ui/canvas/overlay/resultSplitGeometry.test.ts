import { describe, expect, it } from 'vitest';
import {
  splitCompareBeforeClip, splitCompareFractionAt, splitCompareHandleLeft, splitCompareKeyFraction, splitCompareLabels,
  splitComparePhotoRect, splitCompareRelease, splitCompareToggle, splitCompareVisibleSpan, splitCompareX,
} from './resultSplitGeometry';

const area = { width: 1000, height: 700 };

describe('before and after divider arithmetic', () => {
  it('places the photo from the viewport', () => {
    expect(splitComparePhotoRect({ zoom: 0.5, panX: 100, panY: 40 }, { width: 1200, height: 800 })).toEqual({ left: 100, top: 40, width: 600, height: 400 });
  });

  it('keeps the divider inside the visible part of a zoomed, panned photo', () => {
    const photo = splitComparePhotoRect({ zoom: 4, panX: -1500, panY: -900 }, { width: 1200, height: 800 });
    const span = splitCompareVisibleSpan(photo, area)!;
    expect(span).toEqual({ left: 0, top: 0, width: 1000, height: 700 });
    expect(splitCompareX(span, 0.5)).toBe(500);
    // The before picture is laid over the whole photo, so its clip is measured from the photo's own right edge.
    expect(splitCompareBeforeClip(photo, 500)).toBe('inset(0 2800px 0 0)');
  });

  it('uses only the on-screen part when the photo is partly off the area', () => {
    const span = splitCompareVisibleSpan({ left: 800, top: -100, width: 600, height: 400 }, area)!;
    expect(span).toEqual({ left: 800, top: 0, width: 200, height: 300 });
    expect(splitCompareFractionAt(span, 900)).toBe(0.5);
    expect(splitCompareFractionAt(span, 5000)).toBe(1);
    expect(splitCompareFractionAt(span, -5)).toBe(0);
  });

  it('starts past the rulers when the photo runs under them', () => {
    const photo = { left: -300, top: -200, width: 2000, height: 1500 };
    expect(splitCompareVisibleSpan(photo, area, { left: 28, top: 24 })).toEqual({ left: 28, top: 24, width: 972, height: 676 });
    // A photo clear of the rulers is not moved by them.
    expect(splitCompareVisibleSpan({ left: 100, top: 50, width: 600, height: 400 }, area, { left: 28, top: 24 })).toEqual({ left: 100, top: 50, width: 600, height: 400 });
  });

  it('offers nothing when too little photo shows or a number is not finite', () => {
    expect(splitCompareVisibleSpan({ left: 990, top: 0, width: 600, height: 400 }, area)).toBeNull();
    expect(splitCompareVisibleSpan({ left: Number.NaN, top: 0, width: 600, height: 400 }, area)).toBeNull();
    expect(splitCompareVisibleSpan({ left: 0, top: 0, width: 600, height: 400 }, { width: 0, height: 0 })).toBeNull();
  });

  it('shows the whole After at rest and the whole Before at the far end', () => {
    const photo = { left: 100, top: 50, width: 600, height: 400 };
    expect(splitCompareBeforeClip(photo, 100)).toBe('inset(0 600px 0 0)');
    expect(splitCompareBeforeClip(photo, 700)).toBe('inset(0 0px 0 0)');
    expect(splitCompareBeforeClip(photo, 250)).toBe('inset(0 450px 0 0)');
  });

  it('steps with the slider keys and ignores other keys', () => {
    expect(splitCompareKeyFraction(0.5, 'ArrowRight', false)).toBe(0.52);
    expect(splitCompareKeyFraction(0.5, 'ArrowLeft', true)).toBe(0.4);
    expect(splitCompareKeyFraction(0.01, 'ArrowLeft', false)).toBe(0);
    expect(splitCompareKeyFraction(0.99, 'ArrowRight', true)).toBe(1);
    expect(splitCompareKeyFraction(0.3, 'Home', false)).toBe(0);
    expect(splitCompareKeyFraction(0.3, 'End', false)).toBe(1);
    expect(splitCompareKeyFraction(0.3, 'k', false)).toBeNull();
  });

  it('opens at the middle, closes on a second press, and closes a drag released at the left edge', () => {
    expect(splitCompareToggle(0)).toBe(0.5);
    expect(splitCompareToggle(0.37)).toBe(0);
    const span = { left: 0, top: 0, width: 600, height: 400 };
    expect(splitCompareRelease(span, 0.01)).toBe(0);
    expect(splitCompareRelease(span, 0.3)).toBe(0.3);
  });

  it('names a side only when it has room, and keeps the handle on the visible photo', () => {
    const span = { left: 100, top: 0, width: 600, height: 400 };
    expect(splitCompareLabels(span, 130)).toEqual({ before: false, after: true });
    expect(splitCompareLabels(span, 400)).toEqual({ before: true, after: true });
    expect(splitCompareLabels(span, 690)).toEqual({ before: true, after: false });
    expect(splitCompareHandleLeft(span, 100)).toBe(104);
    expect(splitCompareHandleLeft(span, 400)).toBe(388);
    expect(splitCompareHandleLeft(span, 700)).toBe(672);
  });
});
