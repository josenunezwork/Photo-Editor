import { describe, expect, it, vi } from 'vitest';
import { Program } from './program';
import { MAX_CACHED_PROGRAMS, MAX_WARM_PROGRAMS, ProgramCache } from './programCache';

function fakeGl(parallel = true) {
  const state = { complete: false, linked: true, compiled: true, lost: false };
  const gl = {
    VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4,
    getExtension: vi.fn(() => parallel ? { COMPLETION_STATUS_KHR: 5 } : null),
    isContextLost: vi.fn(() => state.lost),
    createShader: vi.fn(() => ({})), shaderSource: vi.fn(), compileShader: vi.fn(),
    getShaderParameter: vi.fn(() => state.compiled), getShaderInfoLog: vi.fn(() => 'bad shader'),
    createProgram: vi.fn(() => ({})), attachShader: vi.fn(), linkProgram: vi.fn(),
    getProgramParameter: vi.fn((_program: unknown, parameter: number) => parameter === 5 ? state.complete : state.linked),
    getProgramInfoLog: vi.fn(() => 'bad link'), deleteShader: vi.fn(), deleteProgram: vi.fn(),
    useProgram: vi.fn(), getUniformLocation: vi.fn(() => null),
  };
  return { gl: gl as unknown as WebGL2RenderingContext, calls: gl, state };
}

describe('issued program lifecycle', () => {
  it('issues without status reads and polls only completion until ready', () => {
    const { gl, calls, state } = fakeGl();
    const program = new Program(gl, 'vertex', 'fragment', 'warm', true);
    expect(program.state).toBe('issued');
    expect(calls.getProgramParameter).not.toHaveBeenCalled();
    expect(calls.getShaderParameter).not.toHaveBeenCalled();
    expect(program.poll()).toBe('issued');
    expect(calls.getProgramParameter).toHaveBeenLastCalledWith(program.handle, 5);
    expect(calls.useProgram).not.toHaveBeenCalled();
    state.complete = true;
    expect(program.poll()).toBe('ready');
    program.use();
    expect(calls.useProgram).toHaveBeenCalledOnce();
  });

  it('blocks on-use on link status even when parallel completion is still false', () => {
    const { gl, calls } = fakeGl();
    const program = new Program(gl, 'vertex', 'fragment', 'warm', true);
    program.use();
    expect(program.state).toBe('ready');
    expect(calls.getProgramParameter).toHaveBeenCalledWith(program.handle, gl.LINK_STATUS);
    expect(calls.useProgram).toHaveBeenCalledOnce();
  });

  it.each(['shader', 'link'])('records a %s failure during polling and throws it on use', kind => {
    const { gl, calls, state } = fakeGl();
    const program = new Program(gl, 'vertex', 'fragment', 'bad', true);
    state.complete = true;
    state.linked = false;
    state.compiled = kind !== 'shader';
    expect(program.poll()).toBe('failed');
    expect(() => program.use()).toThrow(kind === 'shader' ? 'bad shader' : 'bad link');
    expect(calls.useProgram).not.toHaveBeenCalled();
    expect(calls.deleteProgram).toHaveBeenCalledOnce();
    expect(calls.deleteShader).toHaveBeenCalledTimes(2);
    program.destroy();
    expect(calls.deleteProgram).toHaveBeenCalledOnce();
  });

  it('never interprets completion as success after context loss', () => {
    const { gl, calls, state } = fakeGl();
    const program = new Program(gl, 'vertex', 'fragment', 'lost', true);
    state.lost = true;
    state.complete = true;
    expect(program.poll()).toBe('lost');
    expect(calls.getProgramParameter).not.toHaveBeenCalled();
    expect(() => program.use()).toThrow('context');
    expect(calls.useProgram).not.toHaveBeenCalled();
  });

  it('keeps synchronous validation when the extension is absent', () => {
    const { gl, calls } = fakeGl(false);
    const program = new Program(gl, 'vertex', 'fragment', 'fallback', true);
    expect(program.state).toBe('ready');
    expect(calls.getProgramParameter).toHaveBeenCalledWith(program.handle, gl.LINK_STATUS);
    const bad = fakeGl(false);
    bad.state.linked = false;
    expect(() => new Program(bad.gl, 'vertex', 'fragment', 'fallback', true)).toThrow('bad link');
  });

  it('cleans a partial allocation when the second shader cannot be created', () => {
    const { gl, calls } = fakeGl();
    calls.createShader.mockReturnValueOnce({}).mockReturnValueOnce(null as unknown as object);
    expect(() => new Program(gl, 'vertex', 'fragment')).toThrow('Unable to create');
    expect(calls.deleteShader).toHaveBeenCalledOnce();
    expect(calls.linkProgram).not.toHaveBeenCalled();
  });

  it('refuses a destroyed ready program', () => {
    const { gl, calls } = fakeGl();
    const program = new Program(gl, 'vertex', 'fragment');
    program.destroy();
    expect(() => program.use()).toThrow('disposed');
    expect(calls.useProgram).not.toHaveBeenCalled();
  });
});

describe('bounded program cache', () => {
  it('reuses an issued program and waits before returning it to the renderer', () => {
    const { gl, calls } = fakeGl();
    const cache = new ProgramCache(gl, 'vertex');
    expect(cache.warm('same', 'fragment')).toBe(true);
    expect(cache.poll()).toBe(true);
    const program = cache.get('same', 'fragment');
    expect(program.state).toBe('ready');
    expect(cache.get('same', 'fragment')).toBe(program);
    expect(calls.linkProgram).toHaveBeenCalledOnce();
  });

  it.each([true, false])('retains warm failures without reporting until use (parallel=%s)', parallel => {
    const { gl, calls, state } = fakeGl(parallel);
    state.linked = false;
    state.complete = true;
    const cache = new ProgramCache(gl, 'vertex');
    expect(cache.warm('bad', 'fragment')).toBe(true);
    expect(cache.poll()).toBe(false);
    expect(cache.states()).toEqual([{ key: 'bad', state: 'failed' }]);
    expect(() => cache.get('bad', 'fragment')).toThrow('bad link');
    expect(calls.linkProgram).toHaveBeenCalledOnce();
  });

  it('reports the same shader failure text and error object on every later use', () => {
    const sync = fakeGl(false);
    sync.state.linked = false; sync.state.compiled = false;
    let expected: unknown;
    try { new Program(sync.gl, 'vertex', 'fragment'); } catch (error) { expected = error; }
    const deferred = fakeGl();
    deferred.state.linked = false; deferred.state.compiled = false; deferred.state.complete = true;
    const cache = new ProgramCache(deferred.gl, 'vertex');
    cache.warm('bad', 'fragment'); cache.poll();
    let first: unknown;
    try { cache.get('bad', 'fragment'); } catch (error) { first = error; }
    expect(first).toEqual(expected);
    let second: unknown;
    try { cache.get('bad', 'fragment'); } catch (error) { second = error; }
    expect(second).toBe(first);
    expect(deferred.calls.linkProgram).toHaveBeenCalledOnce();
  });

  it('caps speculative entries and never creates a program on a lost context', () => {
    const { gl, calls, state } = fakeGl();
    const cache = new ProgramCache(gl, 'vertex');
    for (let i = 0; i < MAX_WARM_PROGRAMS; i += 1) expect(cache.warm(String(i), 'fragment')).toBe(true);
    expect(cache.warm('extra', 'fragment')).toBe(false);
    expect(cache.warm('0', 'fragment')).toBe(true);
    state.lost = true;
    expect(cache.warm('lost', 'fragment')).toBe(false);
    expect(calls.linkProgram).toHaveBeenCalledTimes(MAX_WARM_PROGRAMS);
    cache.clear();
    expect(cache.size).toBe(0);
    expect(calls.deleteProgram).toHaveBeenCalledTimes(MAX_WARM_PROGRAMS);
    state.lost = false;
    expect(cache.warm('restored', 'fragment')).toBe(true);
  });

  it('evicts the least recently used program and preserves a recent hit', () => {
    const { gl, calls } = fakeGl(false);
    const cache = new ProgramCache(gl, 'vertex');
    const recent = cache.get('0', 'fragment');
    for (let i = 1; i < MAX_CACHED_PROGRAMS; i += 1) cache.get(String(i), 'fragment');
    cache.get('0', 'fragment');
    cache.get('extra', 'fragment');
    expect(cache.size).toBe(MAX_CACHED_PROGRAMS);
    expect(cache.get('0', 'fragment')).toBe(recent);
    expect(cache.states().some(entry => entry.key === '1')).toBe(false);
    expect(calls.deleteProgram).toHaveBeenCalledOnce();
  });
});
