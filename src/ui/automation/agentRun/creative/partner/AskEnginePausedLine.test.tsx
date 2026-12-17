// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ENGINE_FAIL_FAST_COPY } from '@/ui/automation/agentRun/generalImage/engineFailFastGuard';
import { ASK_COPY } from './askCopy';
import { AskEnginePausedLine } from './AskEnginePausedLine';

afterEach(cleanup);

type Paused = Parameters<typeof AskEnginePausedLine>[0]['paused'];
const held = (available: boolean, onOpen = vi.fn()): Paused => ({ id: 1, goal: 'Put it on a beach', express: false, available, onOpen });
const mark = () => document.querySelector('[data-ask-engine-paused-mark]')!;

describe('AskEnginePausedLine', () => {
  it('shows the drained mark beside the paused sentence', () => {
    render(<AskEnginePausedLine paused={held(false)} />);
    expect(mark().getAttribute('data-ask-engine-paused-mark')).toBe('paused');
    expect(mark().querySelector('[data-energy-mark="drained"]')).not.toBeNull();
    expect(mark().querySelector('[data-ask-available-mark]')).toBeNull();
    expect(mark().className).not.toContain('text-success');
    expect(document.querySelector('[data-ask-engine-paused] p')?.textContent).toBe(ENGINE_FAIL_FAST_COPY.paused);
  });

  it('swaps to the ring and tick in the success colour when the engine is available again', () => {
    const onOpen = vi.fn();
    const view = render(<AskEnginePausedLine paused={held(false, onOpen)} />);
    view.rerender(<AskEnginePausedLine paused={held(true, onOpen)} />);
    expect(mark().getAttribute('data-ask-engine-paused-mark')).toBe('available');
    expect(mark().className).toContain('text-success');
    expect(mark().querySelector('[data-ask-available-mark] path')?.getAttribute('d')).toBe('M5.2 8.3l2 2 3.6-4');
    expect(mark().querySelector('[data-energy-mark]')).toBeNull();
    expect(mark().querySelector('[data-ask-available-mark]')?.getAttribute('aria-hidden')).toBe('true');
    expect(document.querySelector('[data-ask-engine-paused] p')?.textContent).toBe(ENGINE_FAIL_FAST_COPY.available);
    fireEvent.click(view.getByRole('button', { name: ASK_COPY.openInEngine }));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('plays the confirm only when the pause lifts on screen', () => {
    const animate = vi.fn(() => ({}));
    Object.defineProperty(Element.prototype, 'animate', { configurable: true, value: animate });
    try {
      const already = render(<AskEnginePausedLine paused={held(true)} />);
      expect(animate).not.toHaveBeenCalled();
      already.unmount();
      const view = render(<AskEnginePausedLine paused={held(false)} />);
      expect(animate).not.toHaveBeenCalled();
      view.rerender(<AskEnginePausedLine paused={held(true)} />);
      expect(animate).toHaveBeenCalledWith([{ transform: 'scale(1)' }, { transform: 'scale(1.06)' }, { transform: 'scale(1)' }], expect.objectContaining({ duration: 320 }));
      expect(animate).toHaveBeenCalledWith([{ opacity: 0 }, { opacity: 1 }], expect.objectContaining({ duration: 160 }));
      expect(animate).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ strokeDashoffset: 0 })]), expect.objectContaining({ duration: 220 }));
    } finally {
      delete (Element.prototype as { animate?: unknown }).animate;
    }
  });
});
