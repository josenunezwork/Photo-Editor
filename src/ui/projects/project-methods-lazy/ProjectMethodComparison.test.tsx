// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { LocalMethodCandidate } from '@/lib/automation/generalImage/methodLocalRunner';
import { prepareMethodComparison, ProjectMethodComparison } from './ProjectMethodComparison';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it.each([false, true])('lets a reviewer inspect both corner logos without losing the product zoom (draft: %s)', draft => {
  const width = 360;
  const height = 320;
  const sourceWidth = 2 * width;
  const sourceHeight = 2 * height;
  const original = new Uint8Array(sourceWidth * sourceHeight * 4);
  const previewWidth = draft ? width / 2 : width;
  const previewHeight = draft ? height / 2 : height;
  const result = new Uint8Array(previewWidth * previewHeight * 4);
  const newBox = { x: 282, y: 18, width: 64, height: 22 };
  original[(newBox.y * 2 * sourceWidth + newBox.x * 2) * 4] = 123;
  result[(newBox.y * previewHeight / height * previewWidth + newBox.x * previewWidth / width) * 4] = 234;
  const candidate: LocalMethodCandidate = {
    source: {
      width: sourceWidth, height: sourceHeight, rgba: original, identity: 'locker',
      revision: '1', decoder: 'test', orientation: 1, profile: 'srgb',
    },
    width, height, mask: new Uint8Array(sourceWidth * sourceHeight),
    transform: {
      scale: 0.5, translateX: 0, translateY: 0, mode: 'centre', canvas: { width, height },
      placedBox: { left: 0, top: 0, right: width, bottom: height },
    },
    background: [255, 255, 255], shadow: 'none', shadowAlpha: null, effects: [],
    logo: { width: newBox.width, height: newBox.height, rgba: new Uint8Array(newBox.width * newBox.height * 4), box: newBox },
    preview: { width: previewWidth, height: previewHeight, rgba: result },
    ...(draft ? { deferredRaster: { margin: 0.06, requiresSubject: true, maxMainPieces: 1 } } : {}),
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const comparison = prepareMethodComparison(candidate, 360);
  render(<ProjectMethodComparison comparison={comparison} title="Locker" />);

  const logo = screen.getByRole('button', { name: COPY.logoDetail });
  fireEvent.click(logo);
  expect(logo.getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('img', { name: `Locker ${COPY.before} ${COPY.logoDetail}` })).toBeTruthy();
  expect(screen.getByRole('img', { name: `Locker ${COPY.after} ${COPY.logoDetail}` })).toBeTruthy();
  expect(comparison.logo?.before.rgba).toContain(123);
  expect(comparison.logo?.after.rgba).toContain(234);

  const detailLabel = draft ? COPY.draftDetail : COPY.actual;
  fireEvent.click(screen.getByRole('button', { name: COPY.draftDetail }));
  expect(screen.getByText(draft ? COPY.draftDetailHelp : COPY.actualDetailHelp)).toBeTruthy();
  expect(screen.getByRole('img', { name: `Locker ${COPY.before} ${detailLabel}` })).toBeTruthy();
  expect(logo.getAttribute('aria-pressed')).toBe('false');
});

it.each([
  { scale: 1, translateX: 0, translateY: 0 },
  { scale: 0.5, translateX: 250, translateY: 250 },
])('aligns a 240px Detail draft window with the same output region: %j', transform => {
  const rgba = new Uint8Array(1000 * 1000 * 4);
  for (let y = 0; y < 1000; y++) for (let x = 0; x < 1000; x++) {
    rgba[(y * 1000 + x) * 4] = Math.floor(x / 4);
    rgba[(y * 1000 + x) * 4 + 3] = 255;
  }
  const candidate = {
    source: { width: 1000, height: 1000, rgba }, width: 1000, height: 1000,
    preview: { width: 640, height: 640, rgba: new Uint8Array(640 * 640 * 4) },
    transform, deferredRaster: {},
  } as LocalMethodCandidate;
  const pair = prepareMethodComparison(candidate, 144).detail!;
  expect(pair.before.width).toBe(240);
  expect(pair.after.width).toBe(240);
  // First output pixel starts at 312.5, rather than source pixel 380.
  const sourceX = (312.5 + 0.5 * 1000 / 640 - transform.translateX) / transform.scale;
  expect(Math.abs(pair.before.rgba[0]! - Math.floor(sourceX / 4))).toBeLessThanOrEqual(1);
});
