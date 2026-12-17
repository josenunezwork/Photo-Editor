// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { holdLoopWhileHidden, holdSvgLoopsWhileHidden } from './askLoopPause';

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
}

function loop() {
  const animation = { playState: 'running', pause: vi.fn(() => { animation.playState = 'paused'; }), play: vi.fn(() => { animation.playState = 'running'; }) };
  return animation;
}

afterEach(() => setVisibility('visible'));

describe('askLoopPause', () => {
  it('holds a looping animation while the tab is hidden and lets it go on when shown again', () => {
    const animation = loop();
    const release = holdLoopWhileHidden(animation as unknown as Animation);
    expect(animation.pause).not.toHaveBeenCalled();
    setVisibility('hidden');
    expect(animation.pause).toHaveBeenCalledTimes(1);
    setVisibility('visible');
    expect(animation.play).toHaveBeenCalledTimes(1);
    release();
    setVisibility('hidden');
    expect(animation.pause).toHaveBeenCalledTimes(1);
  });

  it('holds at once a loop that starts in a hidden tab', () => {
    setVisibility('hidden');
    const animation = loop();
    const release = holdLoopWhileHidden(animation as unknown as Animation);
    expect(animation.pause).toHaveBeenCalledTimes(1);
    release();
  });

  it('counts holders of one SVG: its timeline stays held until the last lets go', () => {
    const svg = Object.assign(document.createElementNS('http://www.w3.org/2000/svg', 'svg'), { pauseAnimations: vi.fn(), unpauseAnimations: vi.fn() });
    const first = holdSvgLoopsWhileHidden(svg);
    const second = holdSvgLoopsWhileHidden(svg);
    setVisibility('hidden');
    expect(svg.pauseAnimations).toHaveBeenCalledTimes(1);
    first();
    first();
    expect(svg.unpauseAnimations).not.toHaveBeenCalled();
    second();
    expect(svg.unpauseAnimations).toHaveBeenCalledTimes(1);
    setVisibility('visible');
    expect(svg.unpauseAnimations).toHaveBeenCalledTimes(1);
  });
});
