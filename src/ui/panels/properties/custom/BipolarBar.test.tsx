// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BipolarBar, signedText } from './BipolarBar';

function gestureSpy() {
  const log = { previews: [] as number[], commits: 0 };
  const createGesture = () => ({ preview: (v: number) => { log.previews.push(v); return true; }, commit: () => { log.commits += 1; return true; }, cancel: () => true });
  return { log, createGesture };
}

beforeEach(() => {
  // Like a browser, report the size once when observing starts.
  vi.stubGlobal('ResizeObserver', class { cb: () => void; constructor(cb: () => void) { this.cb = cb; } observe() { this.cb(); } disconnect() {} unobserve() {} });
  Element.prototype.getBoundingClientRect = () => ({ width: 201, height: 32, top: 0, left: 0, right: 201, bottom: 32, x: 0, y: 0, toJSON: () => ({}) });
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function setup(props: Partial<Parameters<typeof BipolarBar>[0]> = {}) {
  const spy = gestureSpy();
  render(<BipolarBar createGesture={spy.createGesture} defaultValue={0} label="Brightness" max={1} min={-1} step={0.01} value={0.25} {...props} />);
  return { ...spy, bar: screen.getByRole('slider', { name: 'Brightness' }) };
}

describe('BipolarBar', () => {

  it('keeps the keyboard steps, commits once per step, and double-click resets to the default', () => {
    const { bar, log } = setup({ defaultValue: 0.1 });
    fireEvent.keyDown(bar, { key: 'ArrowRight' });
    fireEvent.keyDown(bar, { key: 'ArrowLeft', shiftKey: true });
    fireEvent.keyDown(bar, { key: 'Home' });
    expect(log.previews).toEqual([0.26, 0.15, -1]);
    expect(log.commits).toBe(3);
    fireEvent.doubleClick(document.querySelector('[data-fill-bar]')!);
    expect(log.previews.at(-1)).toBe(0.1);
  });

  it('signs only positive numbers', () => {
    expect(signedText(2, '2')).toBe('+2');
    expect(signedText(-2, '-2')).toBe('-2');
    expect(signedText(0, '0')).toBe('0');
  });
});
