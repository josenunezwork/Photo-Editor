// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { BusyMark } from './BusyMark';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const mark = (view: { container: HTMLElement }) => view.container.querySelector('[data-busy-mark]') as HTMLElement;

describe('BusyMark', () => {

  it('turns a 90 degree arc when the fraction is unknown', () => {
    const view = render(<BusyMark />);
    expect(mark(view).getAttribute('data-busy-mark')).toBe('unknown');
    expect(view.container.querySelector('[data-busy-mark-arc]')?.getAttribute('stroke-dasharray')).toBe('25 100');
    expect(view.container.querySelector('animateTransform')?.getAttribute('dur')).toBe('1.2s');
  });
});
