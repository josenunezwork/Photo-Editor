// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, useRef, useState } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { BLEND_MODES } from '@/engine/blendModes';
import { isNarrowPanelOwnedFocus } from '@/ui/layout/narrowPanelFocus';
import { Select } from './Select';

const choices = BLEND_MODES.filter(mode => mode.id === 'normal' || mode.id === 'dissolve')
  .map(mode => ({ value: mode.id, label: mode.label }));

const originalScrollIntoView = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');
beforeAll(() => {
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: () => undefined });
});
afterAll(() => {
  if (originalScrollIntoView) Object.defineProperty(Element.prototype, 'scrollIntoView', originalScrollIntoView);
  else Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});

function NarrowInspectorSelect({ onPreview }: { onPreview?: (value: string | null) => void }) {
  const drawerRef = useRef<HTMLDivElement>(null);
  const [value, setValue] = useState('normal');
  useEffect(() => {
    const containFocus = (event: FocusEvent) => {
      const drawer = drawerRef.current;
      const target = event.target;
      if (!drawer || !(target instanceof Element) || isNarrowPanelOwnedFocus(drawer, target)) return;
      drawer.focus({ preventScroll: true });
    };
    document.addEventListener('focusin', containFocus);
    return () => document.removeEventListener('focusin', containFocus);
  }, []);
  return <div ref={drawerRef} tabIndex={-1}>
    <Select label="Blend mode" onChange={setValue} options={choices}
      preview={onPreview ? { description: '', onChange: onPreview } : undefined} value={value} />
    <button type="button">Other inspector control</button>
  </div>;
}

function retainSelectExitAnimation(): void {
  const nativeGetComputedStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
    const styles = nativeGetComputedStyle(element, pseudo);
    if (element.getAttribute('role') !== 'listbox') return styles;
    return new Proxy(styles, {
      get(target, key) {
        if (key === 'animationName') return element.getAttribute('data-state') === 'closed' ? 'pop-out' : 'pop-in';
        return Reflect.get(target, key, target);
      },
    });
  });
  vi.stubGlobal('CSS', { ...globalThis.CSS, escape: (value: string) => value });
}

function finishSelectExit(listbox: HTMLElement): void {
  const exit = new Event('animationend', { bubbles: true });
  Object.defineProperty(exit, 'animationName', { value: 'pop-out' });
  act(() => listbox.dispatchEvent(exit));
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Select inside the narrow Inspector', () => {
  it('notifies after the exit animation releases modal visibility', async () => {
    retainSelectExitAnimation();
    const user = userEvent.setup();
    const closed = vi.fn();
    render(<Select label="Blend mode" onClosed={closed} options={choices} value="normal" />);
    screen.getByRole('combobox', { name: 'Blend mode' }).focus();
    await user.keyboard('{ArrowDown}');
    const listbox = await screen.findByRole('listbox');
    await user.keyboard('{Escape}');
    expect(listbox.getAttribute('data-state')).toBe('closed');
    expect(listbox.isConnected).toBe(true);
    expect(closed).not.toHaveBeenCalled();
    finishSelectExit(listbox);
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1));
    expect(listbox.isConnected).toBe(false);
  });

  it('does not use listbox ownership as proof that ArrowDown focused the next option', async () => {
    const user = userEvent.setup();
    render(<NarrowInspectorSelect />);
    screen.getByRole('combobox', { name: 'Blend mode' }).focus();
    await user.keyboard('{ArrowDown}');
    const listbox = await screen.findByRole('listbox');
    const normal = screen.getByRole('option', { name: choices[0]!.label });
    const dissolve = screen.getByRole('option', { name: choices[1]!.label });
    await waitFor(() => expect(document.activeElement).toBe(normal));

    vi.useFakeTimers();
    fireEvent.keyDown(normal, { key: 'ArrowDown' });
    expect(listbox.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(normal);
    expect(document.activeElement).not.toBe(dissolve);

    await act(async () => { vi.runOnlyPendingTimers(); });
    expect(document.activeElement).toBe(dissolve);
  });

  it('returns focus to its trigger when a deferred arrow fires during list close', async () => {
    retainSelectExitAnimation();
    const user = userEvent.setup();
    const preview = vi.fn<(value: string | null) => void>();
    render(<NarrowInspectorSelect onPreview={preview} />);
    const trigger = screen.getByRole('combobox', { name: 'Blend mode' });
    trigger.focus();
    await user.keyboard('{ArrowDown}');
    const listbox = await screen.findByRole('listbox');
    const normal = screen.getByRole('option', { name: choices[0]!.label });
    const dissolve = screen.getByRole('option', { name: choices[1]!.label });
    await waitFor(() => expect(document.activeElement).toBe(normal));
    expect(preview).toHaveBeenCalledWith(choices[0]!.value);

    vi.useFakeTimers();
    fireEvent.keyDown(normal, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(normal);
    fireEvent.keyDown(normal, { key: 'Enter' });
    expect(trigger.textContent).toContain(choices[0]!.label);
    expect(listbox.getAttribute('data-state')).toBe('closed');
    expect(listbox.isConnected).toBe(true);

    await act(async () => { vi.runOnlyPendingTimers(); });
    expect(document.activeElement).toBe(dissolve);
    expect(preview).toHaveBeenLastCalledWith(null);
    finishSelectExit(listbox);
    await act(async () => { vi.runOnlyPendingTimers(); });
    expect(listbox.isConnected).toBe(false);
    expect(document.activeElement).toBe(trigger);
    expect(preview).toHaveBeenLastCalledWith(null);
  });

  it('leaves a deliberately focused drawer control alone when the Select exits', async () => {
    retainSelectExitAnimation();
    const user = userEvent.setup();
    render(<NarrowInspectorSelect />);
    const trigger = screen.getByRole('combobox', { name: 'Blend mode' });
    const other = screen.getByRole('button', { name: 'Other inspector control' });
    trigger.focus();
    await user.keyboard('{ArrowDown}');
    const listbox = await screen.findByRole('listbox');
    const normal = screen.getByRole('option', { name: choices[0]!.label });
    await waitFor(() => expect(document.activeElement).toBe(normal));

    vi.useFakeTimers();
    fireEvent.keyDown(normal, { key: 'Enter' });
    expect(listbox.getAttribute('data-state')).toBe('closed');
    other.focus();
    expect(document.activeElement).toBe(other);
    finishSelectExit(listbox);
    await act(async () => { vi.runOnlyPendingTimers(); });
    expect(listbox.isConnected).toBe(false);
    expect(document.activeElement).toBe(other);
  });

  it('can preview after preview is enabled in an open list and again after reopening', async () => {
    const user = userEvent.setup();
    const preview = vi.fn<(value: string | null) => void>();
    const rendered = render(<NarrowInspectorSelect />);
    const trigger = screen.getByRole('combobox', { name: 'Blend mode' });
    trigger.focus();
    await user.keyboard('{ArrowDown}');
    const normal = await screen.findByRole('option', { name: choices[0]!.label });
    const dissolve = screen.getByRole('option', { name: choices[1]!.label });
    await waitFor(() => expect(document.activeElement).toBe(normal));

    rendered.rerender(<NarrowInspectorSelect onPreview={preview} />);
    fireEvent.keyDown(normal, { key: 'ArrowDown' });
    await waitFor(() => expect(document.activeElement).toBe(dissolve));
    expect(preview).toHaveBeenLastCalledWith(choices[1]!.value);
    fireEvent.keyDown(dissolve, { key: 'Escape' });
    await waitFor(() => expect(preview).toHaveBeenLastCalledWith(null));

    trigger.focus();
    await user.keyboard('{ArrowDown}');
    const reopenedNormal = await screen.findByRole('option', { name: choices[0]!.label });
    await waitFor(() => expect(document.activeElement).toBe(reopenedNormal));
    fireEvent.keyDown(reopenedNormal, { key: 'ArrowDown' });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('option', { name: choices[1]!.label })));
    expect(preview).toHaveBeenLastCalledWith(choices[1]!.value);
  });
});
