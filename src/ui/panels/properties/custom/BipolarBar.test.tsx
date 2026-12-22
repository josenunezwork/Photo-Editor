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
  it('is a named slider with the exact range and a signed readout', () => {
    const { bar } = setup();
    expect(bar.getAttribute('aria-valuemin')).toBe('-1');
    expect(bar.getAttribute('aria-valuemax')).toBe('1');
    expect(bar.getAttribute('aria-valuenow')).toBe('0.25');
    expect(bar.getAttribute('aria-valuetext')).toBe('+0.25');
    cleanup();
    expect(setup({ value: -0.5 }).bar.getAttribute('aria-valuetext')).toBe('-0.5');
    cleanup();
    expect(setup({ value: 0 }).bar.getAttribute('aria-valuetext')).toBe('0');
  });

  it('puts a unit word after a space, and a symbol straight after the number', () => {
    expect(setup({ min: -8, max: 8, step: 0.05, value: 1, suffix: 'stops' }).bar.getAttribute('aria-valuetext')).toBe('+1 stops');
    cleanup();
    expect(setup({ min: -90, max: 90, step: 1, value: 10, suffix: '°' }).bar.getAttribute('aria-valuetext')).toBe('+10°');
  });

  it('draws the zero tick and the value marker as one crisp line each, on whole pixels', () => {
    setup({ min: -0.25, max: 0.75, step: 0.01, value: 0 });
    expect(document.querySelector<HTMLElement>('[data-centre-tick]')!.style.left).toBe('50px');
    expect(document.querySelectorAll('[data-marker]')).toHaveLength(1);
    const marker = document.querySelector<HTMLElement>('[data-marker]')!;
    expect(marker.style.transform).toBe('translateX(49px)');
    expect(marker.className).toContain('w-0.5');
    expect(document.querySelector('[data-zero-notch]')).toBeNull();
    expect(document.querySelector('[data-bipolar-bar="Brightness"]')).not.toBeNull();
  });

  it('gives the track a hairline edge so the range shows on a light panel', () => {
    setup();
    expect(screen.getByRole('slider', { name: 'Brightness' }).className).toContain('border-border');
  });

  it('colours the minus side quietly and the plus side with the accent', () => {
    setup({ value: -0.5 });
    expect(document.querySelector<HTMLElement>('[data-fill="negative"]')!.style.background).toContain('var(--text-secondary)');
    expect(document.querySelector<HTMLElement>('[data-fill="positive"]')!.style.background).toContain('var(--accent)');
  });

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
