// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { LocalMethodCandidate } from '@/lib/automation/generalImage/methodLocalRunner';
import { prepareMethodComparison, ProjectMethodComparison } from './ProjectMethodComparison';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { PROJECT_METHOD_INSPECTOR_COPY as INSPECT } from './projectMethodInspectorCopy';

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

  const logo = screen.getByRole('radio', { name: COPY.logoDetail });
  fireEvent.click(logo);
  expect(logo.getAttribute('aria-checked')).toBe('true');
  expect(screen.getByRole('img', { name: `Locker ${COPY.before} ${COPY.logoDetail}` })).toBeTruthy();
  expect(screen.getByRole('img', { name: `Locker ${COPY.after} ${COPY.logoDetail}` })).toBeTruthy();
  expect(comparison.logo?.before.rgba).toContain(123);
  expect(comparison.logo?.after.rgba).toContain(234);

  const detailLabel = draft ? COPY.draftDetail : COPY.actual;
  fireEvent.click(screen.getByRole('radio', { name: COPY.draftDetail }));
  expect(screen.getByText(draft ? COPY.draftDetailHelp : COPY.actualDetailHelp)).toBeTruthy();
  expect(screen.getByRole('img', { name: `Locker ${COPY.before} ${detailLabel}` })).toBeTruthy();
  expect(logo.getAttribute('aria-checked')).toBe('false');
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

function squarePair(size = 64) {
  const rgba = new Uint8Array(size * size * 4).fill(255);
  const candidate = {
    source: { width: size, height: size, rgba }, width: size, height: size,
    preview: { width: size, height: size, rgba },
    transform: { scale: 1, translateX: 0, translateY: 0 },
  } as unknown as LocalMethodCandidate;
  return prepareMethodComparison(candidate, 512);
}

it('gives a long name its own row, ellipsised in the middle, and fills square frames edge to edge', () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const title = '43-pedestal-mount-for-5-door-high-4c-horizontal-mailboxes-in-dark-bronze.jpg';
  render(<ProjectMethodComparison comparison={squarePair()} title={title} />);
  // The accessible name stays the full name; only the visible text is shortened.
  const heading = screen.getByRole('heading', { name: title });
  expect(heading.getAttribute('title')).toBe(title);
  expect(heading.textContent).toContain('…');
  expect(heading.textContent!.endsWith('bronze.jpg')).toBe(true);
  expect(heading.textContent!.startsWith('43-pedestal')).toBe(true);
  // The name row holds the name, then at most the view switch.
  expect(heading.parentElement?.firstElementChild).toBe(heading);
  expect(heading.parentElement!.children.length).toBeLessThanOrEqual(2);
  for (const side of [COPY.before, COPY.after]) {
    const image = screen.getByRole('img', { name: `${title} ${side}` });
    const frame = image.closest('figure')!;
    expect(frame.className).toContain('aspect-square');
    expect(frame.className).not.toMatch(/\bbg-(input|inset)\b/u);
    expect(image.className).toContain('bg-inset');
    // The caption sits inside the frame, over the photo's top-left corner.
    expect(within(frame).getByText(side).className).toContain('absolute');
  }
});

it('switches views with one radio group of the same names and hands Inspect its opener', () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const candidate = {
    source: { width: 1000, height: 1000, rgba: new Uint8Array(1000 * 1000 * 4) }, width: 1000, height: 1000,
    preview: { width: 640, height: 640, rgba: new Uint8Array(640 * 640 * 4) },
    transform: { scale: 1, translateX: 0, translateY: 0 }, deferredRaster: {},
  } as LocalMethodCandidate;
  const onInspect = vi.fn();
  render(<ProjectMethodComparison comparison={prepareMethodComparison(candidate, 512)} onInspect={onInspect} title="Locker" />);
  const group = screen.getByRole('radiogroup', { name: COPY.viewLabel('Locker') });
  // The view switch shares the name's row, at its right.
  const nameRow = screen.getByRole('heading', { name: 'Locker' }).parentElement!;
  expect(nameRow.contains(group)).toBe(true);
  expect(nameRow.children).toHaveLength(2);
  const whole = within(group).getByRole('radio', { name: COPY.whole });
  const detail = within(group).getByRole('radio', { name: COPY.draftDetail });
  expect(whole.getAttribute('aria-checked')).toBe('true');
  fireEvent.click(detail);
  expect(detail.getAttribute('aria-checked')).toBe('true');
  expect(whole.getAttribute('aria-checked')).toBe('false');
  const image = screen.getByRole<HTMLCanvasElement>('img', { name: `Locker ${COPY.after} ${COPY.draftDetail}` });
  expect([image.style.width, image.style.height]).toEqual(['240px', '240px']);
  const inspect = screen.getByRole('button', { name: INSPECT.inspect });
  expect(inspect.closest('figure')).toBe(image.closest('figure'));
  fireEvent.click(inspect);
  expect(onInspect).toHaveBeenCalledExactlyOnceWith(inspect);
});

it('keeps a section to one tab stop: tabIndex -1 reaches every view choice and Inspect', () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const candidate = {
    source: { width: 1000, height: 1000, rgba: new Uint8Array(1000 * 1000 * 4) }, width: 1000, height: 1000,
    preview: { width: 640, height: 640, rgba: new Uint8Array(640 * 640 * 4) },
    transform: { scale: 1, translateX: 0, translateY: 0 }, deferredRaster: {},
  } as LocalMethodCandidate;
  render(<ProjectMethodComparison comparison={prepareMethodComparison(candidate, 512)} onInspect={vi.fn()} tabIndex={-1} title="Locker" />);
  const group = screen.getByRole('radiogroup', { name: COPY.viewLabel('Locker') });
  expect(group.tabIndex).toBe(-1);
  for (const radio of within(group).getAllByRole('radio')) expect(radio.tabIndex).toBe(-1);
  expect(screen.getByRole('button', { name: INSPECT.inspect }).tabIndex).toBe(-1);
});

it('anchors the Before and After chips and Inspect to the fitted photo, not to the letterbox around it', () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  // A wide photo leaves bands above and below it inside the square frame.
  const rgba = new Uint8Array(200 * 100 * 4).fill(255);
  const candidate = {
    source: { width: 200, height: 100, rgba }, width: 200, height: 100,
    preview: { width: 200, height: 100, rgba },
    transform: { scale: 1, translateX: 0, translateY: 0 },
  } as unknown as LocalMethodCandidate;
  render(<ProjectMethodComparison comparison={prepareMethodComparison(candidate, 512)} onInspect={vi.fn()} title="Shelf" />);
  for (const side of [COPY.before, COPY.after]) {
    const image = screen.getByRole('img', { name: `Shelf ${side}` });
    const box = image.parentElement!;
    expect(box.getAttribute('data-comparison-photo-box')).toBe(side.toLowerCase());
    expect(box.className).toContain('relative');
    // A white result needs an edge on the light card.
    expect(box.className).toContain('after:border-border');
    expect(box.style.aspectRatio).toBe('200 / 100');
    expect(box.style.width).toBe('100%');
    expect(within(box).getByText(side).className).toContain('absolute');
  }
  const inspect = screen.getByRole('button', { name: INSPECT.inspect });
  expect(inspect.parentElement!.getAttribute('data-comparison-photo-box')).toBe('after');
  // Detail shows a window larger than the frame, so its chip stays on the frame.
  fireEvent.click(screen.getByRole('radio', { name: COPY.draftDetail }));
  expect(document.querySelector('[data-comparison-photo-box]')).toBeNull();
  expect(screen.getByText(COPY.before).parentElement!.tagName).toBe('FIGURE');
});
