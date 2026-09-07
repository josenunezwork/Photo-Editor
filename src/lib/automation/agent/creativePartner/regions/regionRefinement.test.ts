import { describe, expect, it } from 'vitest';
import { createRegionRefinementV1, REGION_REFINEMENT_MAX_BYTES } from './regionRefinement';

const initial = () => { const mask = new Uint8Array(64); mask[0] = 255; return mask; };
describe('bounded detached brush refinement', () => {
  it.each(['mouse', 'touch', 'pen', 'keyboard'] as const)('keeps %s painting provisional with local undo and provenance', input => {
    const source = initial(); const session = createRegionRefinementV1(source, 8, 8)!;
    session.configure({ mode: 'add', size: 1, softness: 0 });
    session.begin(1, { x: 3.5, y: 3.5, pressure: 1 }, input);
    expect(session.getSnapshot()![27]).toBeGreaterThan(0);
    expect(source).toEqual(initial());
    expect(session.getState().canUndo).toBe(false);
    session.end(1);
    expect(session.getState().lastInput).toBe(input);
    const added = session.getSnapshot()!;
    session.undo(); expect(session.getSnapshot()).toEqual(source);
    session.redo(); expect(session.getSnapshot()).toEqual(added);
    session.configure({ mode: 'subtract', size: 1, softness: 0 });
    session.begin(2, { x: 3.5, y: 3.5, pressure: 1 }, input); session.end(2);
    expect(session.getSnapshot()![27]).toBeLessThan(added[27]!);
  });
  it('cancels unfinished strokes on second pointer while retaining completed edits', () => {
    const session = createRegionRefinementV1(initial(), 8, 8)!;
    session.configure({ mode: 'add', size: 1, softness: 0 });
    session.begin(1, { x: 2.5, y: 2.5, pressure: 1 }, 'touch'); session.end(1);
    const completed = session.getSnapshot();
    session.begin(2, { x: 6.5, y: 6.5, pressure: 1 }, 'touch');
    expect(session.begin(3, { x: 1, y: 1, pressure: 1 }, 'touch')).toBe(false);
    expect(session.getState().activeStroke).toBe(false);
    expect(session.getSnapshot()).toEqual(completed);
    expect(session.end(2)).toBe(false);
  });
  it('copies caller buffers, rejects malformed settings and resets without losing local undo', () => {
    const source = initial(); const session = createRegionRefinementV1(source, 8, 8)!; source.fill(255);
    expect(session.getSnapshot()).toEqual(initial());
    expect(session.configure({ mode: 'add', size: Infinity, softness: 0 })).toBe(false);
    session.configure({ mode: 'add', size: 1, softness: 0 });
    session.begin(1, { x: 2.5, y: 2.5, pressure: 1 }, 'keyboard'); session.end(1);
    const beforeReset = session.getSnapshot(); session.reset();
    expect(session.getSnapshot()).toEqual(initial()); session.undo(); expect(session.getSnapshot()).toEqual(beforeReset);
  });
  it('bounds undo retention, abandons redo on new work and frees all owned planes', () => {
    const session = createRegionRefinementV1(initial(), 8, 8)!; session.configure({ mode: 'add', size: 1, softness: 0 });
    for (let n = 1; n < 20; n += 1) { session.begin(n, { x: n % 8 + 0.5, y: Math.floor(n / 8) + 0.5, pressure: 1 }, 'mouse'); session.end(n); }
    expect(session.getState().retainedBytes).toBeLessThanOrEqual(session.getState().maximumBytes);
    let steps = 0; while (session.undo()) steps += 1;
    expect(steps).toBe(8);
    session.begin(22, { x: 6.5, y: 6.5, pressure: 1 }, 'mouse'); session.end(22);
    expect(session.getState().canRedo).toBe(false);
    session.dispose(); expect(session.getState().retainedBytes).toBe(0); expect(session.getSnapshot()).toBeNull();
  });
  it('budgets the full 3 MP stroke and history envelope before allocation', () => {
    const session = createRegionRefinementV1(new Uint8Array(3_000_000), 2000, 1500)!;
    expect(session.getState().historyLimit).toBe(4);
    expect(session.getState().maximumBytes).toBeLessThanOrEqual(REGION_REFINEMENT_MAX_BYTES);
    session.dispose();
    expect(createRegionRefinementV1(new Uint8Array(), 3001, 1000)).toBeNull();
  });
});
