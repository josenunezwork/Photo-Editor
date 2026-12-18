import { describe, expect, it, vi } from 'vitest';

import { createSection, MAX_HOLDS, type AwakeDeps } from './awake';
import type { SectionContext } from '../ipcRouter';

const context = {} as SectionContext;

function setup() {
  let next = 100;
  let closed = () => undefined as void;
  const started: number[] = [];
  const stopped: number[] = [];
  const deps: AwakeDeps = {
    blocker: {
      start: vi.fn((type) => { expect(type).toBe('prevent-app-suspension'); started.push(next); return next++; }),
      stop: vi.fn((id) => { stopped.push(id); }),
    },
    onWindowClosed: (listener) => { closed = listener; },
  };
  const section = createSection(context, deps);
  const hold = () => (section.handlers['awake.hold'] as unknown as () => { id: string })();
  const release = (id: string) => (section.handlers['awake.release'] as unknown as (r: { id: string }) => null)({ id });
  return { deps, section, hold, release, started, stopped, close: () => closed() };
}

describe('awake section', () => {
  it('starts one blocker per hold and stops it on release, once', () => {
    const { hold, release, started, stopped } = setup();
    const { id } = hold();
    expect(id).toMatch(/^[0-9a-f]{32}$/u);
    expect(started).toEqual([100]);
    release(id);
    release(id);
    expect(stopped).toEqual([100]);
  });

  it('refuses a seventeenth hold and accepts one after a release', () => {
    const { hold, release } = setup();
    const ids = Array.from({ length: MAX_HOLDS }, () => hold().id);
    expect(() => hold()).toThrow();
    release(ids[0]!);
    expect(() => hold()).not.toThrow();
  });

  it('ignores an unknown id', () => {
    const { release, stopped } = setup();
    expect(release('f'.repeat(32))).toBeNull();
    expect(stopped).toEqual([]);
  });

  it('releases every hold on window close and on quit', () => {
    const a = setup();
    a.hold(); a.hold();
    a.close();
    expect(a.stopped).toEqual([100, 101]);
    a.close();
    expect(a.stopped).toEqual([100, 101]);
    const b = setup();
    b.hold();
    void b.section.stop?.();
    expect(b.stopped).toEqual([100]);
  });

  it('keeps the app alive while a hold is live, and not after its release or after stop', () => {
    const a = setup();
    expect(a.section.keepsAppAlive?.()).toBeNull();
    const { id } = a.hold();
    expect(a.section.keepsAppAlive?.()).toBe('work');
    a.release(id);
    expect(a.section.keepsAppAlive?.()).toBeNull();
    const b = setup();
    b.hold();
    void b.section.stop?.();
    expect(b.section.keepsAppAlive?.()).toBeNull();
  });

  it('passes its smoke check and leaves no hold behind', () => {
    const { section, stopped } = setup();
    expect(section.smoke?.()).toEqual({ holdAndRelease: true });
    expect(stopped).toEqual([100]);
  });
});
