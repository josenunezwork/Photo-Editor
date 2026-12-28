// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { IdleProgramWarmup } from './idleProgramWarmup';
import { MAX_CACHED_PROGRAMS, MAX_WARM_PROGRAMS, ProgramCache } from './programCache';
import { newNodeForPhoto } from '@/lib/effect/patternSize';

function createFakeGl() {
  const canvas = document.createElement('canvas');
  let nextProgramId = 1;
  const deletedPrograms = new Set<number>();
  const gl = {
    canvas,
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    LINK_STATUS: 0x8b82,
    COMPILE_STATUS: 0x8b81,
    isContextLost: () => false,
    getExtension: () => null,
    createShader: () => ({}),
    shaderSource: () => undefined,
    compileShader: () => undefined,
    deleteShader: () => undefined,
    createProgram: () => ({ id: nextProgramId++ }),
    attachShader: () => undefined,
    linkProgram: () => undefined,
    getProgramParameter: () => true,
    getShaderParameter: () => true,
    deleteProgram: (program: { id: number }) => { deletedPrograms.add(program.id); },
  } as unknown as WebGL2RenderingContext;
  return { gl, deletedPrograms };
}

describe('IdleProgramWarmup & ProgramCache', () => {
  const origRequest = window.requestIdleCallback;
  const origCancel = window.cancelIdleCallback;

  afterEach(() => {
    window.requestIdleCallback = origRequest;
    window.cancelIdleCallback = origCancel;
  });

  function stubIdle() {
    let scheduled: IdleRequestCallback | null = null;
    window.requestIdleCallback = ((cb: IdleRequestCallback) => {
      scheduled = cb;
      return 1;
    }) as typeof window.requestIdleCallback;
    window.cancelIdleCallback = (() => {
      scheduled = null;
    }) as typeof window.cancelIdleCallback;
    return {
      step: () => {
        if (!scheduled) return false;
        const next: IdleRequestCallback = scheduled;
        scheduled = null;
        next({ didTimeout: false, timeRemaining: () => 10 });
        return true;
      },
    };
  }

  it('warms unsharp and the four missing common filters after existing priority programs through real ProgramCache', () => {
    const idle = stubIdle();
    const { gl } = createFakeGl();
    const cache = new ProgramCache(gl, 'void main() {}');
    const warmup = new IdleProgramWarmup(gl, cache, () => false);
    try {
      for (let i = 0; i < 100 && idle.step(); i += 1) { /* drain */ }
    } finally {
      warmup.dispose();
    }

    const warmed = cache.states().map((entry) => entry.key);
    expect(warmed.slice(0, 12)).toEqual([
      'copy',
      'effect-fade',
      'selection-clip',
      'curves',
      'levels',
      'hue-saturation',
      'selective-color-channel-bound',
      'color-balance',
      'color-temperature',
      'vibrance',
      'point',
      'edge-safe-guide-pack',
    ]);
    const tritoneIndex = warmed.indexOf('tritone');
    expect(tritoneIndex).toBeGreaterThan(0);
    expect(warmed).toContain('unsharp');
    expect(warmed).toContain('shadows-highlights');
    expect(warmed).toContain('area-luminance');
    expect(warmed.indexOf('motion-blur')).toBeGreaterThan(tritoneIndex);
    expect(warmed.indexOf('motion-blur-strided')).toBeGreaterThan(tritoneIndex);
    expect(warmed.indexOf('box-blur')).toBeGreaterThan(tritoneIndex);
    expect(warmed.indexOf('box-blur-strided')).toBeGreaterThan(tritoneIndex);
    expect(warmed.indexOf('high-pass')).toBeGreaterThan(tritoneIndex);
    // What a new Smooth Skin draws with: it reads redness by the blood index, on its own and inside an area.
    expect(warmed.indexOf('smooth-skin-blood')).toBeGreaterThan(tritoneIndex);
    expect(warmed.indexOf('smooth-skin-blood-join')).toBeGreaterThan(tritoneIndex);
    // Niche filters stay on-demand rather than bloating every photo open.
    expect(warmed).not.toContain('glitch');
    expect(warmed).not.toContain('kaleidoscope');
    expect(warmed).not.toContain('polar-coords');
    expect(warmed.length).toBeLessThanOrEqual(MAX_WARM_PROGRAMS);
    cache.clear();
  });

  it('promotes urgent hover requests ahead of remaining background queue items', () => {
    const idle = stubIdle();
    const { gl } = createFakeGl();
    const cache = new ProgramCache(gl, 'void main() {}');
    const warmup = new IdleProgramWarmup(gl, cache, () => false);
    try {
      // Hovering a queued filter and an on-demand filter jumps both to the next idle tick.
      const large = { width: 4096, height: 4096 };
      warmup.enqueue([newNodeForPhoto('motion-blur', large)], large.width, large.height);
      warmup.enqueue([newNodeForPhoto('glitch', large)], large.width, large.height);
      idle.step();
      expect(cache.states().map((entry) => entry.key)).toEqual(['motion-blur', 'motion-blur-strided']);
      idle.step();
      expect(cache.states().map((entry) => entry.key)).toEqual(['motion-blur', 'motion-blur-strided', 'glitch', 'copy']);
    } finally {
      warmup.dispose();
      cache.clear();
    }
  });

  it('never evicts active programs during speculative warmup and respects MAX_WARM_PROGRAMS', () => {
    expect(MAX_WARM_PROGRAMS).toBeLessThan(MAX_CACHED_PROGRAMS);
    const { gl, deletedPrograms } = createFakeGl();
    const cache = new ProgramCache(gl, 'void main() {}');

    // Fill cache near capacity with active (non-warmed) programs.
    const activeCount = MAX_CACHED_PROGRAMS - 4;
    const activeIds: number[] = [];
    for (let i = 0; i < activeCount; i += 1) {
      const program = cache.get(`active-${i}`, `frag-${i}`);
      activeIds.push((program.handle as unknown as { id: number }).id);
    }

    // Speculative warm fills only the 4 remaining slots and refuses once full without evicting active programs.
    let admitted = 0;
    for (let i = 0; i < MAX_WARM_PROGRAMS; i += 1) {
      if (cache.warm(`warm-${i}`, `warm-frag-${i}`)) admitted += 1;
    }
    expect(admitted).toBe(4);
    expect(cache.size).toBe(MAX_CACHED_PROGRAMS);
    for (const id of activeIds) expect(deletedPrograms.has(id)).toBe(false);
    cache.clear();

    // Even in an empty cache, warm() stops at MAX_WARM_PROGRAMS.
    let warmedInEmpty = 0;
    for (let i = 0; i < MAX_CACHED_PROGRAMS; i += 1) {
      if (cache.warm(`only-warm-${i}`, `frag-${i}`)) warmedInEmpty += 1;
    }
    expect(warmedInEmpty).toBe(MAX_WARM_PROGRAMS);
    cache.clear();
  });
});
