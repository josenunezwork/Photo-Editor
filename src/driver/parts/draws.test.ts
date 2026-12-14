// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

import { installDrawCounter, isWorkspaceCanvas } from './draws';

/** A fake WebGL world: prototypes with spy draw calls and a controllable clock. */
function fakeGl() {
  let now = 0;
  const calls: unknown[][] = [];
  class FakeGl2 {
    constructor(readonly canvas: unknown) {}
    drawArrays(...args: unknown[]) { calls.push(args); return 'drawn'; }
    drawElements(...args: unknown[]) { calls.push(args); }
    drawArraysInstanced(...args: unknown[]) { calls.push(args); }
    drawElementsInstanced(...args: unknown[]) { calls.push(args); }
    drawRangeElements(...args: unknown[]) { calls.push(args); }
  }
  class FakeGl1 {
    constructor(readonly canvas: unknown) {}
    drawArrays(...args: unknown[]) { calls.push(args); }
    drawElements(...args: unknown[]) { calls.push(args); }
  }
  const win = { performance: { now: () => now }, WebGL2RenderingContext: FakeGl2, WebGLRenderingContext: FakeGl1 };
  return { win, calls, FakeGl1, FakeGl2, tick: (ms: number) => { now += ms; } };
}

function canvas(where: 'workspace' | 'outside', size = 800): HTMLCanvasElement {
  const element = document.createElement('canvas');
  element.width = size;
  element.height = size;
  const host = document.createElement('div');
  if (where === 'workspace') host.id = 'canvas-workspace';
  host.appendChild(element);
  document.body.appendChild(host);
  return element;
}

describe('workspace draw counter', () => {
  it('counts every draw form on a workspace canvas and passes the call through unchanged', () => {
    const gl = fakeGl();
    const counter = installDrawCounter(gl.win);
    const ctx2 = new gl.FakeGl2(canvas('workspace'));
    const ctx1 = new gl.FakeGl1(canvas('workspace'));
    gl.tick(10);
    expect(ctx2.drawArrays(4, 0, 3)).toBe('drawn');
    ctx2.drawElements(4, 6, 5123, 0);
    ctx2.drawArraysInstanced(4, 0, 3, 2);
    ctx2.drawElementsInstanced(4, 6, 5123, 0, 2);
    gl.tick(5);
    ctx2.drawRangeElements(4, 0, 5, 6, 5123, 0);
    ctx1.drawArrays(4, 0, 3);
    expect(gl.calls[0]).toEqual([4, 0, 3]);
    expect(gl.calls).toHaveLength(6);
    expect(counter.read()).toEqual({ count: 6, lastAt: 15 });
    expect(counter.recent(3, 15)).toBe(2);
    expect(counter.recent(100, 15)).toBe(6);
  });

  it('a non-workspace canvas, a small workspace canvas and an offscreen canvas do not count', () => {
    const gl = fakeGl();
    const counter = installDrawCounter(gl.win);
    new gl.FakeGl2(canvas('outside')).drawArrays(4, 0, 3);
    new gl.FakeGl2(canvas('workspace', 64)).drawArrays(4, 0, 3);
    new gl.FakeGl2({ width: 800, height: 800 }).drawArrays(4, 0, 3);
    expect(gl.calls).toHaveLength(3);
    expect(counter.read()).toEqual({ count: 0, lastAt: null });
    expect(isWorkspaceCanvas(canvas('workspace'))).toBe(true);
    expect(isWorkspaceCanvas(canvas('outside'))).toBe(false);
  });

  it('installs once: a second install returns the same counter and does not wrap again', () => {
    const gl = fakeGl();
    const first = installDrawCounter(gl.win);
    const wrapped = gl.FakeGl2.prototype.drawArrays;
    const second = installDrawCounter(gl.win);
    expect(second).toBe(first);
    expect(gl.FakeGl2.prototype.drawArrays).toBe(wrapped);
    new gl.FakeGl2(canvas('workspace')).drawArrays(4, 0, 3);
    expect(first.read().count).toBe(1);
  });

  it('never reads pixels', () => {
    const gl = fakeGl();
    const readPixels = vi.fn();
    (gl.FakeGl2.prototype as unknown as Record<string, unknown>).readPixels = readPixels;
    installDrawCounter(gl.win);
    new gl.FakeGl2(canvas('workspace')).drawArrays(4, 0, 3);
    expect(readPixels).not.toHaveBeenCalled();
  });

  it('does nothing without WebGL', () => {
    const counter = installDrawCounter({ performance: { now: () => 0 } });
    expect(counter.read()).toEqual({ count: 0, lastAt: null });
  });
});
