// @vitest-environment jsdom
import { readFileSync } from 'node:fs';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createHandleChromeYield, HANDLE_YIELD_ATTRIBUTE, type HandleChromeYield } from './handleChromeYield';

function place(element: Element, left: number, top: number, width: number, height: number) {
  element.getBoundingClientRect = () => new DOMRect(left, top, width, height);
}

describe('floating controls over a handle', () => {
  let surface: HTMLElement;
  let bar: HTMLElement;
  let bell: HTMLElement;
  let chrome: HandleChromeYield;
  const yields = (element: Element) => element.getAttribute(HANDLE_YIELD_ATTRIBUTE) === 'true';
  /** Canvas-local zones; the canvas starts at (50, 40) on the page. */
  const underBar = { left: 700, right: 720, top: 520, bottom: 540 };
  const inTheOpen = { left: 300, right: 320, top: 200, bottom: 220 };

  beforeEach(() => {
    document.body.innerHTML = '<div id="canvas"><canvas></canvas><div data-canvas-bottom-controls="true"><button>Zoom in</button></div><div data-canvas-notification-seat="true"></div></div><div data-ask-draft-bar=""></div>';
    surface = document.querySelector('canvas')!;
    bar = document.querySelector('[data-canvas-bottom-controls]')!;
    bell = document.querySelector('[data-canvas-notification-seat]')!;
    place(surface, 50, 40, 900, 580);
    place(bar, 690, 572, 248, 36);
    place(bell, 648, 572, 36, 36);
    place(document.querySelector('[data-ask-draft-bar]')!, 300, 572, 300, 36);
    chrome = createHandleChromeYield();
  });
  afterEach(() => { chrome.dispose(); vi.restoreAllMocks(); document.body.innerHTML = ''; });

  it('yields only the control a handle is under, and gives it back when the handle leaves', () => {
    chrome.sync(surface, { zones: [underBar], drag: null }, 0);
    expect([yields(bar), yields(bell)]).toEqual([true, false]);
    chrome.sync(surface, { zones: [inTheOpen], drag: null }, 1);
    expect(yields(bar)).toBe(false);
  });

  it('yields while a drag passes beneath, and returns on release', () => {
    chrome.sync(surface, { zones: [], drag: { x: 760, y: 550 } }, 0);
    expect(yields(bar)).toBe(true);
    chrome.sync(surface, null, 1);
    expect(yields(bar)).toBe(false);
  });

  it('reports every control in canvas pixels and never fades the Ask draft bar', () => {
    const seats = chrome.sync(surface, { zones: [{ left: 260, right: 280, top: 540, bottom: 560 }], drag: null }, 0);
    expect(seats).toContainEqual({ left: 640, right: 888, top: 532, bottom: 568 });
    expect(seats).toContainEqual({ left: 250, right: 550, top: 532, bottom: 568 });
    expect(document.querySelector('[data-ask-draft-bar]')!.hasAttribute(HANDLE_YIELD_ATTRIBUTE)).toBe(false);
  });

  it('keeps a control the pointer is on until the pointer leaves, so a second click cannot fall through', () => {
    const matches = vi.spyOn(bar, 'matches').mockReturnValue(true);
    chrome.sync(surface, { zones: [underBar], drag: null }, 0);
    expect(yields(bar)).toBe(false);
    matches.mockReturnValue(false);
    expect(chrome.recheck(surface, 100)).toBe(false);
    expect(yields(bar)).toBe(false);
    chrome.recheck(surface, 300);
    expect(yields(bar)).toBe(true);
  });

  it('notices a control that moves while the frame rests', () => {
    chrome.sync(surface, { zones: [inTheOpen], drag: null }, 0);
    expect(chrome.recheck(surface, 300)).toBe(false);
    place(bar, 340, 230, 248, 36);
    expect(chrome.recheck(surface, 600)).toBe(true);
    expect(yields(bar)).toBe(true);
  });

  it('gives everything back behind Projects and on unmount', () => {
    chrome.sync(surface, { zones: [underBar], drag: null }, 0);
    document.getElementById('canvas')!.setAttribute('inert', '');
    chrome.recheck(surface, 300);
    expect(yields(bar)).toBe(false);
    document.getElementById('canvas')!.removeAttribute('inert');
    chrome.recheck(surface, 600);
    expect(yields(bar)).toBe(true);
    chrome.dispose();
    expect(yields(bar)).toBe(false);
  });

  it('is what the stylesheet fades and takes the pointer from, in the shared swap time', () => {
    const css = readFileSync('src/theme/motion.css', 'utf8');
    expect(css).toContain(`:root [${HANDLE_YIELD_ATTRIBUTE}=true],:root [${HANDLE_YIELD_ATTRIBUTE}=true] *{pointer-events:none}`);
    expect(css).toMatch(new RegExp(`\\[${HANDLE_YIELD_ATTRIBUTE}\\]\\{transition:opacity var\\(--mo-swap\\)`));
  });

  it('is wired to the transform, crop and selection painters', () => {
    const view = readFileSync('src/ui/canvas/CanvasView.tsx', 'utf8');
    expect(view).toContain('claimHandles({ zones: transformHandleZones(shown), drag: null })');
    expect(view).toContain('claimHandles({ zones, drag: pointer })');
    expect(view).toContain('claimHandles({ zones: cropHandleZones(box), drag: held && toScreen(held) })');
    expect(view).toContain('claimHandles({ zones: closingPointZones(interaction.points, 3), drag: null })');
    expect(view).toContain('if (!handleClaim) handleChromeYield.sync(overlay, null, frameNow);');
  });
});
