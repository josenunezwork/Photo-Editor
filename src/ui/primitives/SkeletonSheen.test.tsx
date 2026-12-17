// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectsLoading } from '@/ui/hub/ProjectsLoading';
import { GeometryProgressDialog } from '@/ui/canvas/GeometryProgressDialog';
import { geometryEditProgressMessage } from '@/ui/canvas/geometryEditCopy';
import { SKELETON_SHEEN_SECONDS, SkeletonSheen, skeletonSheenPhase } from './SkeletonSheen';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); document.body.replaceChildren(); });
const reduce = (on: boolean) => vi.stubGlobal('matchMedia', () => ({ matches: on }));

describe('skeleton sheen', () => {
  it('offsets each list item and keeps it inside one sweep', () => {
    expect(skeletonSheenPhase(0)).toBe(0);
    expect(skeletonSheenPhase(2)).toBeCloseTo(0.36);
    expect(skeletonSheenPhase(40)).toBeLessThan(SKELETON_SHEEN_SECONDS);
  });
  it('sweeps while motion is allowed and holds still under reduced motion', () => {
    reduce(false);
    const moving = render(<svg><foreignObject /></svg>).container;
    moving.remove();
    const { container, unmount } = render(<SkeletonSheen index={3} />);
    const animate = container.querySelector('animate');
    expect(animate?.getAttribute('begin')).toBe('-0.54s');
    unmount();
    reduce(true);
    expect(render(<SkeletonSheen />).container.querySelector('animate')).toBeNull();
  });
  it('loading projects draw sheen tiles with label bars and no grey pulse', () => {
    reduce(false);
    const { container } = render(<ProjectsLoading />);
    expect(container.querySelectorAll('[data-projects-loading-tile] [data-skeleton-sheen]')).toHaveLength(6);
    expect(container.querySelectorAll('[data-skeleton-label]')).toHaveLength(6);
    expect(container.querySelector('.animate-pulse')).toBeNull();
    expect(container.querySelector('[data-projects-loading]')?.getAttribute('aria-busy')).toBe('true');
  });
  it('geometry progress keeps one signal, the bar, with a still operation glyph', () => {
    reduce(false);
    const known = render(<GeometryProgressDialog work={{ label: geometryEditProgressMessage({ kind: 'flip-horizontal' }, 65), cancel: null }} />);
    expect(document.querySelector('[data-energy-mark]')).toBeNull();
    expect(document.querySelector('.animate-spin')).toBeNull();
    expect(document.querySelector('[data-geometry-progress-glyph]')).not.toBeNull();
    expect(document.querySelector('[data-geometry-progress-fill] [data-skeleton-sheen]')).not.toBeNull();
    expect(document.querySelector('[data-geometry-progress-waiting]')).toBeNull();
    known.unmount();
    render(<GeometryProgressDialog work={{ label: 'Working…', cancel: null }} />);
    expect(document.querySelector('[data-geometry-progress-waiting] [data-skeleton-sheen]')).not.toBeNull();
    expect(document.querySelector('.animate-pulse')).toBeNull();
  });
  it('follows the reduced-motion setting while mounted', () => {
    let matches = false;
    const listeners = new Set<() => void>();
    vi.stubGlobal('matchMedia', () => ({
      get matches() { return matches; },
      addEventListener: (_: string, fn: () => void) => { listeners.add(fn); },
      removeEventListener: (_: string, fn: () => void) => { listeners.delete(fn); },
    }));
    const { container } = render(<SkeletonSheen />);
    expect(container.querySelector('animate')).not.toBeNull();
    act(() => { matches = true; listeners.forEach((fn) => { fn(); }); });
    expect(container.querySelector('animate')).toBeNull();
    act(() => { matches = false; listeners.forEach((fn) => { fn(); }); });
    expect(container.querySelector('animate')).not.toBeNull();
  });
});
