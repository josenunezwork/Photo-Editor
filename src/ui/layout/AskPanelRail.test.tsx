// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AskPanelRail } from './AskPanelRail';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { publishCanvasDraftPresence } from '@/lib/shell/canvasDraftPresence';

afterEach(() => { cleanup(); document.body.replaceChildren(); act(() => { publishCanvasDraftPresence(false); }); });

describe('AskPanelRail Ask launch', () => {
  it('seats a live Ask spark ahead of the panels, and only there', () => {
    render(<AskPanelRail />);
    expect(screen.getByRole('complementary', { name: 'Panels' })).toBeTruthy();
    const button = screen.getByRole('button', { name: 'Back to Ask' });
    expect(button.getAttribute('data-ask-panel-rail-ask')).toBe('true');
    expect(button.querySelectorAll('svg[data-ask-mark-live="true"]').length).toBe(1);
    expect(document.querySelectorAll('[data-ask-panel-rail] svg[data-ask-mark-live]').length).toBe(1);
    expect(screen.getAllByRole('button')[0]).toBe(button);
    for (const name of ['Layers', 'Adjust', 'History', 'Color']) expect(screen.getByRole('button', { name })).not.toBeNull();
    // The Layers panel is one icon everywhere: the same Layers the panel header draws, not Layers3.
    expect(screen.getByRole('button', { name: 'Layers' }).querySelector('svg')?.getAttribute('class')).toMatch(/lucide-layers\b(?!-)/);
  });

  it('breaks the Ask seat from the four panel seats with a rule', () => {
    render(<AskPanelRail />);
    const rule = document.querySelector('[data-ask-panel-rail-break="true"]');
    expect(rule?.getAttribute('aria-hidden')).toBe('true');
    expect(rule?.previousElementSibling?.contains(screen.getByRole('button', { name: 'Back to Ask' }))).toBe(true);
    expect(rule?.nextElementSibling?.contains(screen.getByRole('button', { name: 'Layers' }))).toBe(true);
  });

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
  it('names the Ask seat from the entry copy and says when a draft waits', () => {
    expect(ASK_ENTRY_COPY.backToAsk).toBe('Back to Ask');
    render(<AskPanelRail />);
    const button = screen.getByRole('button', { name: ASK_ENTRY_COPY.backToAsk });
    expect(button.getAttribute('aria-description')).toBeNull();
    expect(button.querySelector('svg')!.getAttribute('data-ask-mark-waiting')).toBeNull();
    act(() => { publishCanvasDraftPresence(true); });
    expect(button.getAttribute('aria-description')).toBe(ASK_ENTRY_COPY.waiting);
    expect(button.querySelector('svg')!.getAttribute('data-ask-mark-waiting')).toBe('true');
  });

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
  const dot = () => history().querySelector<HTMLElement>('[data-ask-panel-rail-dot]')!;

  it('keeps a dot on History once the Keep light lands, until History is opened', async () => {
    render(<AskPanelRail />);
    expect(dot().className).toContain('opacity-0');
    expect(dot().getAttribute('aria-hidden')).toBe('true');
    const landing = landOn(history());
    // The light is still in flight: nothing yet.
    await act(async () => { await Promise.resolve(); });
    expect(history().getAttribute('data-ask-panel-rail-new')).toBeNull();
    act(() => { landing.dispatchEvent(new Event('animationstart')); });
    expect(history().getAttribute('data-ask-panel-rail-new')).toBe('true');
    expect(dot().className).toContain('opacity-100');
    expect(history().getAttribute('aria-label')).toBe('History' + ASK_ENTRY_COPY.historyNew);
    expect(document.querySelectorAll('[data-ask-panel-rail-new]').length).toBe(1);
    fireEvent.click(history());
    expect(history().getAttribute('data-ask-panel-rail-new')).toBeNull();
    expect(history().getAttribute('aria-label')).toBe('History');
    expect(dot().className).toContain('opacity-0');
  });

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
