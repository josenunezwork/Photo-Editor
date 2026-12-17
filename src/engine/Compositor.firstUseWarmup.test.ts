// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { beginDeferredProgramLinks, deferProgramLinks, pollIssuedPrograms, Program } from './gl/program';

/** Any GL call not named here returns an empty object, so the real constructor runs without a GPU. */
function fakeGl(parallel = true) {
  const state = { complete: false, linked: true, compiled: true, lost: false, linkReads: 0 };
  const named: Record<string, unknown> = {
    VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4,
    getExtension: (name: string) => name === 'KHR_parallel_shader_compile' ? (parallel ? { COMPLETION_STATUS_KHR: 5 } : null) : {},
    isContextLost: () => state.lost,
    getShaderParameter: () => state.compiled, getShaderInfoLog: () => 'bad shader', getProgramInfoLog: () => 'bad link',
    getProgramParameter: (_program: unknown, parameter: number) => {
      if (parameter === 5) return state.complete;
      state.linkReads += 1;
      return state.linked;
    },
    getParameter: () => 4096, getSupportedExtensions: () => [], checkFramebufferStatus: () => 0x8CD5, FRAMEBUFFER_COMPLETE: 0x8CD5,
    canvas: { addEventListener: () => undefined, removeEventListener: () => undefined },
  };
  const gl = new Proxy(named, {
    get: (target, key: string) => key in target ? target[key] : (typeof key === 'string' && /^[A-Z_0-9]+$/.test(key) ? 0 : () => ({})),
  });
  return { gl: gl as unknown as WebGL2RenderingContext, state };
}

const glHolder = vi.hoisted(() => ({ gl: null as unknown }));
vi.mock('./gl/context', async importOriginal => ({
  ...(await importOriginal<typeof import('./gl/context')>()),
  createGL: () => ({
    gl: glHolder.gl,
    caps: { maxTextureSize: 4096, colorBufferFloat: true, colorBufferHalfFloat: true, floatLinear: true, textureFloatLinear: true },
    formats: new Proxy({}, { get: () => ({ internalFormat: 0, format: 0, type: 0 }) }),
  }),
}));

describe('deferred program links', () => {
  it('issues programs inside the scope without reading link status, and polling settles them', () => {
    const { gl, state } = fakeGl();
    const program = deferProgramLinks(() => new Program(gl, 'v', 'f'));
    expect(program.state).toBe('issued');
    expect(state.linkReads).toBe(0);
    expect(pollIssuedPrograms(gl)).toBe(1);
    state.complete = true;
    expect(pollIssuedPrograms(gl)).toBe(0);
    expect(program.state).toBe('ready');
    expect(pollIssuedPrograms(gl)).toBe(0);
  });

  it('settles synchronously on first use when the parallel link has not finished', () => {
    const { gl, state } = fakeGl();
    const program = deferProgramLinks(() => new Program(gl, 'v', 'f'));
    program.use();
    expect(program.state).toBe('ready');
    expect(state.linkReads).toBe(1);
    expect(pollIssuedPrograms(gl)).toBe(0);
  });

  it('still throws a broken shader on first use', () => {
    const { gl, state } = fakeGl();
    state.linked = false; state.compiled = false;
    const program = deferProgramLinks(() => new Program(gl, 'v', 'f'));
    expect(() => program.use()).toThrow('bad shader');
  });

  it('links at construction as before without the extension, and outside the scope', () => {
    const plain = fakeGl(false);
    deferProgramLinks(() => new Program(plain.gl, 'v', 'f'));
    expect(plain.state.linkReads).toBe(1);
    const outside = fakeGl();
    expect(new Program(outside.gl, 'v', 'f').state).toBe('ready');
    expect(() => deferProgramLinks(() => { throw new Error('boom'); })).toThrow('boom');
    expect(new Program(outside.gl, 'v', 'f').state).toBe('ready');
    const end = beginDeferredProgramLinks();
    end(); end();
    expect(new Program(outside.gl, 'v', 'f').state).toBe('ready');
  });

  it('drops issued programs on context loss and disposal', () => {
    const { gl, state } = fakeGl();
    const a = deferProgramLinks(() => new Program(gl, 'v', 'f'));
    const b = deferProgramLinks(() => new Program(gl, 'v', 'f'));
    a.destroy();
    expect(pollIssuedPrograms(gl)).toBe(1);
    state.lost = true;
    expect(pollIssuedPrograms(gl)).toBe(0);
    expect(b.state).toBe('lost');
  });
});

describe('Compositor first use', () => {
  it('constructs its built-in programs without reading one link status', async () => {
    const { gl, state } = fakeGl();
    glHolder.gl = gl;
    const { Compositor } = await import('./Compositor');
    const compositor = new Compositor(document.createElement('canvas'));
    expect(state.linkReads).toBe(0);
    const issued = pollIssuedPrograms(gl);
    expect(issued).toBeGreaterThanOrEqual(17);
    state.complete = true;
    expect(pollIssuedPrograms(gl)).toBe(0);
    expect(state.linkReads).toBe(issued);
    compositor.dispose();
  });
});

describe('idle stroke backup warm', () => {
  let jobs: Map<number, IdleRequestCallback>;
  let next: number;
  beforeEach(() => {
    jobs = new Map(); next = 0;
    vi.stubGlobal('requestIdleCallback', vi.fn((callback: IdleRequestCallback) => { jobs.set(++next, callback); return next; }));
    vi.stubGlobal('cancelIdleCallback', vi.fn((id: number) => { jobs.delete(id); }));
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  async function fixture() {
    const { Compositor } = await import('./Compositor');
    let lost = false;
    const compositor = Object.create(Compositor.prototype) as InstanceType<typeof Compositor>;
    const warm = vi.fn(() => true);
    const load = vi.fn(() => Promise.resolve(true));
    Object.assign(compositor, { disposed: false, strokeBackupWarmTask: null, warmStrokeBackup: warm, loadGpuPaint: load, isContextLost: () => lost });
    const runIdle = () => { const all = [...jobs]; jobs.clear(); for (const [, job] of all) job({ didTimeout: false, timeRemaining: () => 20 }); };
    return { compositor, warm, load, runIdle, lose: () => { lost = true; } };
  }

  it('warms in idle time, not in the hover, and coalesces repeated hovers', async () => {
    const { compositor, warm, load, runIdle } = await fixture();
    expect(compositor.requestStrokeBackupWarm('layer-1')).toBe(true);
    expect(compositor.requestStrokeBackupWarm('layer-1')).toBe(false);
    expect(load).toHaveBeenCalled();
    expect(warm).not.toHaveBeenCalled();
    runIdle();
    expect(warm).toHaveBeenCalledOnce();
    expect(warm).toHaveBeenCalledWith('layer-1', 'layer');
    // After a stroke takes the backup, a later hover asks again.
    expect(compositor.requestStrokeBackupWarm('layer-1')).toBe(true);
  });

  it('replaces a pending warm for another target and skips a lost context', async () => {
    const { compositor, warm, runIdle, lose } = await fixture();
    compositor.requestStrokeBackupWarm('layer-1');
    compositor.requestStrokeBackupWarm('mask-1', 'mask');
    runIdle();
    expect(warm.mock.calls).toEqual([['mask-1', 'mask']]);
    compositor.requestStrokeBackupWarm('layer-1');
    lose();
    runIdle();
    expect(warm).toHaveBeenCalledOnce();
    expect(compositor.requestStrokeBackupWarm('layer-1')).toBe(false);
  });
});
