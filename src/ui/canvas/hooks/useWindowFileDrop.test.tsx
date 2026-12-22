// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useWindowFileDrop } from './useWindowFileDrop';

afterEach(cleanup);
function drag(type: string, target: EventTarget = window, files = true, items?: Array<{ kind: string; type: string }>) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', { value: { types: files ? ['Files'] : ['text/plain'], items } });
  act(() => { target.dispatchEvent(event); });
  return event;
}
describe('window file drop', () => {
  it('shows a hint over chrome, ignores text, and survives crossing child elements', () => {
    const onDrop = vi.fn();
    const { result } = renderHook(() => useWindowFileDrop(onDrop));
    drag('dragenter', window, false);
    expect(result.current).toBeNull();
    drag('dragenter'); drag('dragenter'); drag('dragleave');
    expect(result.current).toEqual({ count: 1, type: '' });
    drag('dragleave');
    expect(result.current).toBeNull();
  });
  it('says how many files are held and the type of a single one, and keeps one object while nothing changes', () => {
    const { result } = renderHook(() => useWindowFileDrop(vi.fn()));
    drag('dragenter', window, true, [{ kind: 'file', type: 'image/PNG' }]);
    const shown = result.current;
    expect(shown).toEqual({ count: 1, type: 'image/png' });
    drag('dragover', window, true, [{ kind: 'file', type: 'image/PNG' }]);
    expect(result.current).toBe(shown);
    drag('dragover', window, true, [{ kind: 'file', type: 'image/png' }, { kind: 'file', type: '' }]);
    expect(result.current).toEqual({ count: 2, type: '' });
  });
  it('handles a chrome drop once and retires the hint', () => {
    const drop = vi.fn();
    const { result } = renderHook(() => useWindowFileDrop(drop));
    drag('dragenter');
    expect(drag('dragover').defaultPrevented).toBe(true);
    expect(drag('drop').defaultPrevented).toBe(true);
    expect(drop).toHaveBeenCalledTimes(1);
    expect(result.current).toBeNull();
  });
  it('preserves project and layer drop ownership, including stopped propagation', () => {
    const drop = vi.fn();
    const { result } = renderHook(() => useWindowFileDrop(drop));
    const card = document.createElement('div'); document.body.append(card);
    card.addEventListener('dragover', event => event.preventDefault());
    const consume = (event: Event) => event.preventDefault();
    card.addEventListener('drop', consume);
    drag('dragenter'); drag('dragover', card);
    expect(result.current).toBeNull();
    drag('dragenter'); drag('drop', card);
    expect(result.current).toBeNull();
    expect(drop).not.toHaveBeenCalled();
    card.removeEventListener('drop', consume);
    card.addEventListener('drop', event => { event.preventDefault(); event.stopPropagation(); });
    drag('dragenter'); drag('drop', card);
    expect(result.current).toBeNull();
    expect(drop).not.toHaveBeenCalled();
    card.remove();
  });
  it.each(['blur', 'dragend', 'escape'])('clears a cancelled gesture on %s', kind => {
    const drop = vi.fn();
    const { result, unmount } = renderHook(() => useWindowFileDrop(drop));
    drag('dragenter');
    act(() => { window.dispatchEvent(kind === 'escape' ? new KeyboardEvent('keydown', { key: 'Escape' }) : new Event(kind)); });
    expect(result.current).toBeNull();
    unmount(); drag('drop');
    expect(drop).not.toHaveBeenCalled();
  });
});
