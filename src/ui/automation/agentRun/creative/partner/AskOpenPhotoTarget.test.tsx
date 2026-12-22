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
});
