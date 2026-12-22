// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ENGINE_FAILURE_COPY } from '@/ui/automation/agentRun/generalImage/engineProblemFixCopy';
import { AskEnginePausedLine, askEngineHeldReply } from './AskEnginePausedLine';

afterEach(cleanup);

type Paused = Parameters<typeof AskEnginePausedLine>[0]['paused'];
const held = (available: boolean, onOpen = vi.fn()): Paused => ({ id: 1, goal: 'Put it on a beach', express: false, available, onOpen });
// The card loads on demand (it lives with the image task); wait for it after a first render.
const ready = () => waitFor(() => expect(document.querySelector('[data-ask-engine-paused-mark]')).not.toBeNull());

describe('AskEnginePausedLine', () => {

  it('opens the engine door from the paused card, with Engine… its one primary', async () => {
    const onOpen = vi.fn();
    const onOpenEngineDoor = vi.fn();
    const view = render(<AskEnginePausedLine paused={held(false, onOpen)} onOpenEngineDoor={onOpenEngineDoor} />);
    await ready();
    expect(document.querySelectorAll('[data-engine-failure-primary]')).toHaveLength(1);
    fireEvent.click(view.getByRole('button', { name: 'Image Engine…' }));
    expect(onOpenEngineDoor).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('without a door, Engine… opens the held request for review as before', async () => {
    const onOpen = vi.fn();
    const view = render(<AskEnginePausedLine paused={held(false, onOpen)} />);
    await ready();
    fireEvent.click(view.getByRole('button', { name: 'Image Engine…' }));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('records the card\'s own words as the held reply', () => {
    expect(askEngineHeldReply({ ...held(false), ownsReply: true })).toBe(ENGINE_FAILURE_COPY.paused);
    expect(askEngineHeldReply({ ...held(true), ownsReply: true })).toBe(ENGINE_FAILURE_COPY.back);
    expect(askEngineHeldReply(held(false))).toBeNull();
  });

  it('plays the confirm only when the pause lifts on screen', async () => {
    const animate = vi.fn(() => ({}));
    Object.defineProperty(Element.prototype, 'animate', { configurable: true, value: animate });
    try {
      const already = render(<AskEnginePausedLine paused={held(true)} />);
      await ready();
      expect(animate).not.toHaveBeenCalled();
      already.unmount();
      const view = render(<AskEnginePausedLine paused={held(false)} />);
      await ready();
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
