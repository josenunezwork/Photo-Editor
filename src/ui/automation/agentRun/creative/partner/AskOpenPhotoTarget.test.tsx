// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AskOpenPhotoTarget } from './AskOpenPhotoTarget';
import { ASK_COPY } from './askCopy';
import { ASK_OPEN_PHOTO_COPY } from './askOpenPhotoCopy';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function target(): HTMLElement {
  const node = document.querySelector<HTMLElement>('[data-ask-photo-target="true"]');
  if (!node) throw new Error('no photo target');
  return node;
}

/** Dispatches a cancelable drag event on `on` and returns it with its `preventDefault` spied. */
function drag(type: string, types: readonly string[], on: EventTarget = document.body, itemTypes: readonly string[] = []) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  // Getters that throw prove the component never reads the dragged files: only each item's kind and type are listed.
  const items = itemTypes.map(itemType => ({ kind: 'file', type: itemType, getAsFile(): never { throw new Error('a file was read'); } }));
  const dataTransfer = { types, items, get files(): never { throw new Error('files were read'); } };
  Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
  const prevented = vi.spyOn(event, 'preventDefault');
  const stopped = vi.spyOn(event, 'stopPropagation');
  act(() => { on.dispatchEvent(event); });
  return { event, prevented, stopped };
}

/** Every absolute coordinate pair a path of M/L/Q/H/V/A commands passes through or steers by. */
function pathPoints(d: string): Array<[number, number]> {
  const points: Array<[number, number]> = [];
  let x = 0;
  let y = 0;
  for (const [, command, rest] of d.matchAll(/([MLQHVAZ])([^MLQHVAZ]*)/gu)) {
    const n = (rest ?? '').trim().split(/[\s,]+/u).filter(Boolean).map(Number);
    if (command === 'H') x = n[0]!;
    else if (command === 'V') y = n[0]!;
    else if (command === 'A') { x = n[5]!; y = n[6]!; }
    else if (command === 'Z') continue;
    else {
      for (let i = 0; i + 1 < n.length; i += 2) { x = n[i]!; y = n[i + 1]!; points.push([x, y]); }
      continue;
    }
    points.push([x, y]);
  }
  return points;
}

describe('AskOpenPhotoTarget', () => {
  it('shows the invite and calls each button\'s handler', () => {
    const onOpenPhoto = vi.fn();
    const onCreateDocument = vi.fn();
    const onTrySample = vi.fn();
    render(<AskOpenPhotoTarget onOpenPhoto={onOpenPhoto} onCreateDocument={onCreateDocument} onTrySample={onTrySample} waitingWords={false} />);

    expect(screen.getByText(ASK_OPEN_PHOTO_COPY.invite)).toBeTruthy();
    expect(screen.queryByText(ASK_OPEN_PHOTO_COPY.wordsWaiting)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.openPhoto }));
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.createDocument }));
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.trySample }));
    expect(onOpenPhoto).toHaveBeenCalledTimes(1);
    expect(onCreateDocument).toHaveBeenCalledTimes(1);
    expect(onTrySample).toHaveBeenCalledTimes(1);
  });

  it('renders only the buttons it has handlers for, and the waiting line inside the target', () => {
    render(<AskOpenPhotoTarget onOpenPhoto={() => undefined} waitingWords />);

    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(target().contains(screen.getByText(ASK_OPEN_PHOTO_COPY.wordsWaiting))).toBe(true);
  });

  it('lights while files are dragged over the window and rests on drop, without touching the events', () => {
    render(<AskOpenPhotoTarget onOpenPhoto={() => undefined} waitingWords={false} />);
    expect(target().dataset.dropReady).toBeUndefined();
    expect(target().className).toContain('border-control');

    const events = [drag('dragenter', ['Files'])];
    expect(target().dataset.dropReady).toBe('true');
    expect(target().className).toContain('border-ask');
    expect(target().className).not.toContain('border-control');
    expect(target().style.backgroundColor).toContain('var(--ask)');
    expect(screen.getByText(ASK_OPEN_PHOTO_COPY.dropNow)).toBeTruthy();
    expect(screen.queryByText(ASK_OPEN_PHOTO_COPY.invite)).toBeNull();
    expect(document.querySelector('[data-ask-glyph="photoSpark"]')?.getAttribute('data-lifted')).toBe('true');

    events.push(drag('dragover', ['Files']));
    expect(target().dataset.dropReady).toBe('true');
    events.push(drag('drop', ['Files']));
    expect(target().dataset.dropReady).toBeUndefined();
    expect(screen.getByText(ASK_OPEN_PHOTO_COPY.invite)).toBeTruthy();

    events.push(drag('dragenter', ['Files']), drag('dragleave', ['Files']));
    expect(target().dataset.dropReady).toBeUndefined();
    for (const { event, prevented, stopped } of events) {
      expect(prevented).not.toHaveBeenCalled();
      expect(stopped).not.toHaveBeenCalled();
      expect(event.defaultPrevented).toBe(false);
    }
  });

  it('stays lit across nested elements until the drag has left every one of them', () => {
    render(<AskOpenPhotoTarget waitingWords={false} />);

    drag('dragenter', ['Files'], document.body);
    drag('dragenter', ['Files'], target());
    drag('dragleave', ['Files'], document.body);
    expect(target().dataset.dropReady).toBe('true');
    drag('dragleave', ['Files'], target());
    expect(target().dataset.dropReady).toBeUndefined();
  });

  it('ignores a drag that carries no files', () => {
    render(<AskOpenPhotoTarget waitingWords={false} />);

    drag('dragenter', ['text/plain']);
    drag('dragover', ['text/uri-list']);
    expect(target().dataset.dropReady).toBeUndefined();
  });

  it('ignores a file drag the browser lists as holding no image, and lights for one that holds an image', () => {
    render(<AskOpenPhotoTarget waitingWords={false} />);

    drag('dragenter', ['Files'], document.body, ['application/pdf']);
    expect(target().dataset.dropReady).toBeUndefined();
    drag('dragleave', ['Files'], document.body, ['application/pdf']);
    drag('dragenter', ['Files'], document.body, ['application/pdf', 'image/png']);
    expect(target().dataset.dropReady).toBe('true');
  });

  it('still sees a drag whose events a handler below stops', () => {
    render(<AskOpenPhotoTarget waitingWords={false} />);
    const stop = (event: Event) => event.stopPropagation();
    document.body.addEventListener('dragenter', stop);
    try {
      drag('dragenter', ['Files']);
      expect(target().dataset.dropReady).toBe('true');
    } finally {
      document.body.removeEventListener('dragenter', stop);
    }
  });

  it('rests when a drag goes quiet without a dragleave, and a mid-drag dragover relights it', () => {
    vi.useFakeTimers();
    render(<AskOpenPhotoTarget waitingWords={false} />);

    drag('dragover', ['Files']);
    expect(target().dataset.dropReady).toBe('true');
    act(() => { vi.advanceTimersByTime(1000); });
    drag('dragover', ['Files']);
    act(() => { vi.advanceTimersByTime(1000); });
    expect(target().dataset.dropReady).toBe('true');
    act(() => { vi.advanceTimersByTime(300); });
    expect(target().dataset.dropReady).toBeUndefined();
  });

  it('draws the family glyph: open frame, horizon, one Ask spark, all inside the grid', () => {
    render(<AskOpenPhotoTarget waitingWords={false} />);
    const svg = document.querySelector('svg[data-ask-glyph="photoSpark"]');
    if (!svg) throw new Error('no glyph');

    expect(svg.getAttribute('viewBox')).toBe('0 0 16 16');
    expect(svg.getAttribute('width')).toBe('32');
    expect(svg.getAttribute('stroke-width')).toBe('1');
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.getAttribute('stroke')).toBe('currentColor');

    const paths = Array.from(svg.querySelectorAll('path'));
    expect(svg.children).toHaveLength(3);
    expect(paths.map((path) => path.getAttribute('d'))).toEqual([
      'M8 2.25H5A2.75 2.75 0 0 0 2.25 5V11A2.75 2.75 0 0 0 5 13.75H11A2.75 2.75 0 0 0 13.75 11V8',
      'M2.25 11L5.5 7.75L8.25 10.25L10 8.75L13.75 10.75',
      'M12 1.5Q12.39 3.61 14.5 4Q12.39 4.39 12 6.5Q11.61 4.39 9.5 4Q11.61 3.61 12 1.5Z',
    ]);
    const sparks = paths.filter((path) => path.getAttribute('fill') === 'var(--ask)');
    expect(sparks).toHaveLength(1);
    expect(sparks[0]!.getAttribute('stroke')).toBe('none');

    const [frame, horizon, spark] = paths.map((path) => pathPoints(path.getAttribute('d') ?? ''));
    // Stroked paths keep their centres in 2.25..13.75; the unstroked spark may use the ink box 1.5..14.5.
    for (const [x, y] of [...frame!, ...horizon!]) {
      expect(Math.min(x, y)).toBeGreaterThanOrEqual(2.25);
      expect(Math.max(x, y)).toBeLessThanOrEqual(13.75);
      // The spark's corner stays clear of every other stroke.
      expect(x > 8.25 && y < 7.75).toBe(false);
    }
    for (const [x, y] of spark!) {
      expect(Math.min(x, y)).toBeGreaterThanOrEqual(1.5);
      expect(Math.max(x, y)).toBeLessThanOrEqual(14.5);
    }
  });

  it('mounts the still form under reduced motion and still changes colour for a drag', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined,
    }));
    render(<AskOpenPhotoTarget waitingWords={false} />);
    const svg = document.querySelector<SVGSVGElement>('svg[data-ask-glyph="photoSpark"]');
    if (!svg) throw new Error('no glyph');

    for (const path of Array.from(svg.querySelectorAll('path'))) {
      expect(path.getAttribute('pathLength')).toBeNull();
      expect(path.getAttribute('style') ?? '').not.toMatch(/transition|dash|opacity/u);
    }
    expect(svg.querySelector('animate, animateTransform, animateMotion')).toBeNull();
    expect(svg.style.transition).toBe('');
    expect(target().style.transition).toBe('');

    drag('dragenter', ['Files']);
    expect(target().className).toContain('border-ask');
    expect(screen.getByText(ASK_OPEN_PHOTO_COPY.dropNow)).toBeTruthy();
    expect(svg.getAttribute('data-lifted')).toBeNull();
    expect(svg.style.transform).toBe('translateY(0)');
  });

  it('starts undrawn and arrives at the drawn glyph when motion is allowed', () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    render(<AskOpenPhotoTarget waitingWords={false} />);
    const [frame, , spark] = Array.from(document.querySelectorAll<SVGPathElement>('svg[data-ask-glyph="photoSpark"] path'));

    expect(frame!.style.strokeDashoffset).toBe('1');
    expect(spark!.style.opacity).toBe('0');
    act(() => { frames.shift()?.(0); });
    act(() => { frames.shift()?.(16); });
    expect(frame!.style.strokeDashoffset).toBe('0');
    expect(spark!.style.opacity).toBe('1');
    expect(spark!.style.transform).toBe('scale(1)');
  });

  it('gives the primary its own row with the two others side by side under it', () => {
    render(<AskOpenPhotoTarget onOpenPhoto={() => undefined} onCreateDocument={() => undefined} onTrySample={() => undefined} waitingWords={false} />);
    const actions = document.querySelector('[data-ask-photo-actions]')!;
    expect(actions.children).toHaveLength(2);
    expect(actions.children[0]!.textContent).toBe(ASK_COPY.openPhoto);
    expect([...actions.children[1]!.children].map(button => button.textContent)).toEqual([ASK_COPY.createDocument, ASK_COPY.trySample]);
  });
});
