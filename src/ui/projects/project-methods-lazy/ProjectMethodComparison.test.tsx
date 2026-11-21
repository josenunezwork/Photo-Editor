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
  fireEvent.click(screen.getByRole('button', { name: COPY.draftDetail, exact: true }));
  expect(screen.getByText(draft ? COPY.draftDetailHelp : COPY.actualDetailHelp)).toBeTruthy();
  expect(screen.getByRole('img', { name: `Locker ${COPY.before} ${detailLabel}` })).toBeTruthy();
  expect(logo.getAttribute('aria-pressed')).toBe('false');
});
