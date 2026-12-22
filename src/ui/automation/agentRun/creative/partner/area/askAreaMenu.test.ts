// The mark's menu: which jobs for which mark, and what Ask does with a right-click on the photo.
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CREATIVE_ASSIGNMENT_REGIONAL_OPERATIONS_V1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import { ASK_AREA_COPY } from './askAreaCopy';
import {
  ASK_AREA_CONTEXT_EVENT,
  ASK_AREA_MENU_JOBS,
  askAreaMenuRows,
  followAskAreaMenuContext,
  getAskAreaMenuContext,
  provideAskAreaContextMarker,
  readAskAreaContextRequest,
  resetAskAreaMenuForTests,
  takeAskAreaContextRequest,
  type AskAreaContextRequest,
  type AskAreaMenuRow,
} from './askAreaMenu';

const names = (rows: readonly AskAreaMenuRow[]) => rows.map(row => (row.kind === 'job' ? row.job.label : row.kind));

describe('askAreaMenuRows', () => {
  it('a Point mark offers Remove, Recolor…, Brighter in that order, then More', () => {
    expect(names(askAreaMenuRows({ coverage: 0.1 }))).toEqual(['Remove', 'Recolor…', 'Brighter', 'more']);
    expect(ASK_AREA_COPY.menuMore).toBe('More');
  });

  it('offers only treatments admitted inside an area', () => {
    const admitted: readonly string[] = CREATIVE_ASSIGNMENT_REGIONAL_OPERATIONS_V1;
    const jobs = askAreaMenuRows({ coverage: 0.1 }).flatMap(row => (row.kind === 'job' ? [row.job] : []));
    for (const job of jobs) for (const kind of job.operations) expect(admitted).toContain(kind);
    // A job whose treatment is not admitted is left out; Remove is not a treatment and stays.
    expect(names(askAreaMenuRows({ coverage: 0.1, admitted: ['color-range'] }))).toEqual(['Remove', 'Recolor…', 'more']);
    expect(names(askAreaMenuRows({ coverage: 0.1, admitted: [] }))).toEqual(['Remove', 'more']);
  });

  it('Remove alone carries the paid badge, and only Recolor… ends open for the box', () => {
    expect(ASK_AREA_MENU_JOBS.filter(job => job.paid).map(job => job.id)).toEqual(['remove']);
    expect(ASK_AREA_MENU_JOBS.filter(job => !job.send).map(job => job.id)).toEqual(['recolor']);
    expect(ASK_AREA_MENU_JOBS.find(job => job.id === 'recolor')!.words.endsWith(' ')).toBe(true);
  });

  it('a mark covering more than half the photo puts "Mark less" first', () => {
    expect(names(askAreaMenuRows({ coverage: 0.5 }))[0]).toBe('Remove');
    expect(names(askAreaMenuRows({ coverage: 0.51 }))).toEqual(['mark-less', 'Remove', 'Recolor…', 'Brighter', 'more']);
    expect(ASK_AREA_COPY.menuMarkLess).toBe('Mark less');
  });

  it('"Pick Layer…" is the last row only when more than one layer is under the pointer', () => {
    expect(names(askAreaMenuRows({ coverage: 0.1, layersUnderPointer: 1 }))).not.toContain('pick-layer');
    expect(names(askAreaMenuRows({ coverage: 0.1 }))).not.toContain('pick-layer');
    expect(names(askAreaMenuRows({ coverage: 0.9, layersUnderPointer: 2 })).at(-1)).toBe('pick-layer');
    expect(ASK_AREA_COPY.menuPickLayer).toBe('Pick Layer…');
  });
});

describe('a right-click on the photo', () => {
  afterEach(resetAskAreaMenuForTests);

  const W = 10, H = 10;
  const mark = () => { const mask = new Float32Array(W * H); mask.fill(1, 0, 3 * W); return mask; };
  const request = (x: number, y: number, layers = 2): AskAreaContextRequest =>
    ({ documentId: 'doc', x, y, layerIds: Array.from({ length: layers }, (_, i) => `layer-${i}`), pickLayer: vi.fn() });

  it('the canvas announces it under the name Ask listens for, before its layer picker', () => {
    const source = readFileSync('src/ui/canvas/hooks/useCanvasInteraction.ts', 'utf8');
    const handler = source.slice(source.indexOf('const onCanvasContextMenu'), source.indexOf('const onCanvasDoubleClick'));
    const announcer = readFileSync('src/ui/canvas/canvasContextMenu.ts', 'utf8');
    expect(announcer).toContain(`new CustomEvent('${ASK_AREA_CONTEXT_EVENT}', { cancelable: true,`);
    expect(handler).toContain('announceAskArea(');
    expect(handler.indexOf('announceAskArea(')).toBeLessThan(handler.lastIndexOf('setLayerPicker({'));
    // The canvas is in the first chunk: it must not import Ask to say this.
    expect(source + announcer).not.toMatch(/from '[^']*partner\/area\//u);
  });

  it('reads only its own, well-formed event', () => {
    const detail = request(1, 1);
    expect(readAskAreaContextRequest(new CustomEvent(ASK_AREA_CONTEXT_EVENT, { detail }))).toEqual(detail);
    expect(readAskAreaContextRequest(new CustomEvent('other', { detail }))).toBeNull();
    expect(readAskAreaContextRequest(new CustomEvent(ASK_AREA_CONTEXT_EVENT, { detail: { documentId: 'doc' } }))).toBeNull();
  });

  it('on the mark: its layers join that mark’s menu', () => {
    const mask = mark();
    const asked = request(4, 1);
    expect(takeAskAreaContextRequest(asked, { mask, width: W, height: H, busy: false })).toBe(true);
    expect(getAskAreaMenuContext()).toEqual({ request: asked, mask, replaces: null });
  });

  it('off the mark with nothing to mark the object: left to the layer picker', () => {
    expect(takeAskAreaContextRequest(request(4, 8), { mask: mark(), width: W, height: H, busy: false })).toBe(false);
    expect(takeAskAreaContextRequest(request(4, 8), { mask: null, width: W, height: H, busy: false })).toBe(false);
    expect(getAskAreaMenuContext()).toBeNull();
  });

  it('off the mark: marks the object under the pointer, and the menu takes the layers when that mark lands', () => {
    const marker = vi.fn();
    const forget = provideAskAreaContextMarker(marker);
    const old = mark();
    expect(takeAskAreaContextRequest(request(4, 8), { mask: old, width: W, height: H, busy: false })).toBe(true);
    expect(marker).toHaveBeenCalledWith({ x: 4, y: 8 });
    followAskAreaMenuContext(old);
    expect(getAskAreaMenuContext()!.mask).toBeNull();
    const landed = mark();
    followAskAreaMenuContext(landed);
    expect(getAskAreaMenuContext()!.mask).toBe(landed);
    // A later mark is not the one the right-click was on.
    followAskAreaMenuContext(mark());
    expect(getAskAreaMenuContext()).toBeNull();
    forget();
    expect(takeAskAreaContextRequest(request(4, 8), { mask: null, width: W, height: H, busy: false })).toBe(false);
  });

  it('while Ask is marking or waiting for a point, the right-click is left alone', () => {
    provideAskAreaContextMarker(vi.fn());
    expect(takeAskAreaContextRequest(request(4, 1), { mask: mark(), width: W, height: H, busy: true })).toBe(false);
  });
});
