// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AskPanelRail } from './AskPanelRail';
import { publishCanvasDraftPresence } from '@/lib/shell/canvasDraftPresence';

afterEach(() => { cleanup(); document.body.replaceChildren(); act(() => { publishCanvasDraftPresence(false); }); });

describe('AskPanelRail Ask launch', () => {

  it('engages on hover and focus, and lets go on leave and blur', () => {
    render(<AskPanelRail />);
    const button = screen.getByRole('button', { name: 'Back to Ask' });
    const engaged = () => button.querySelector('svg')!.getAttribute('data-ask-mark-engaged');
    expect(engaged()).toBeNull();
    fireEvent.pointerEnter(button);
    expect(engaged()).toBe('true');
    fireEvent.pointerLeave(button);
    expect(engaged()).toBeNull();
    fireEvent.focus(button);
    expect(engaged()).toBe('true');
    fireEvent.blur(button);
    expect(engaged()).toBeNull();
  });

  it('puts the cursor back in the Ask box', () => {
    render(<><textarea data-ask-composer="true" aria-label="Ask box" /><AskPanelRail /></>);
    fireEvent.click(screen.getByRole('button', { name: 'Back to Ask' }));
    expect(document.activeElement).toBe(screen.getByLabelText('Ask box'));
  });

  it('prefers a live #general-image-direction field over the Ask box, falling back when disabled or hidden', () => {
    render(<><input id="general-image-direction" aria-label="Engine direction" /><textarea data-ask-composer="true" aria-label="Ask box" /><AskPanelRail /></>);
    const direction = screen.getByLabelText('Engine direction') as HTMLInputElement;
    const composer = screen.getByLabelText('Ask box');
    const back = screen.getByRole('button', { name: 'Back to Ask' });
    // jsdom draws nothing, so an undrawn field falls back to the Ask box until it has a box on screen.
    fireEvent.click(back);
    expect(document.activeElement).toBe(composer);
    const rects = vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue({ length: 1 } as unknown as DOMRectList);
    fireEvent.click(back);
    expect(document.activeElement).toBe(direction);

    direction.disabled = true;
    fireEvent.click(back);
    expect(document.activeElement).toBe(composer);

    direction.disabled = false;
    direction.hidden = true;
    fireEvent.click(back);
    expect(document.activeElement).toBe(composer);
    rects.mockRestore();
  });
});

describe('AskPanelRail state', () => {

  /** What `playEnergyDrain` appends for its target: a fixed element at the target's own left and top. */
  function landOn(target: Element): HTMLSpanElement {
    const rect = target.getBoundingClientRect();
    const landing = document.createElement('span');
    landing.className = 'energy-landing';
    landing.style.left = `${String(rect.left)}px`;
    landing.style.top = `${String(rect.top)}px`;
    document.body.append(landing);
    return landing;
  }
  const history = () => document.querySelector<HTMLButtonElement>('[data-ask-panel-rail-button="history"]')!;

  it('still shows the dot where the landing never animates, and ignores a light bound elsewhere', async () => {
    render(<AskPanelRail />);
    const elsewhere = document.createElement('span');
    elsewhere.className = 'energy-landing';
    elsewhere.style.left = '400px';
    elsewhere.style.top = '300px';
    document.body.append(elsewhere);
    await act(async () => { await Promise.resolve(); });
    act(() => { elsewhere.dispatchEvent(new Event('animationstart')); elsewhere.remove(); });
    await act(async () => { await Promise.resolve(); });
    expect(history().getAttribute('data-ask-panel-rail-new')).toBeNull();
    const landing = landOn(history());
    await act(async () => { await Promise.resolve(); });
    landing.remove();
    await waitFor(() => { expect(history().getAttribute('data-ask-panel-rail-new')).toBe('true'); });
  });
});
