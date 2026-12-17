import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  discardStaleGlErrors,
  glBatchClean,
  glCallClean,
  glPerCallErrorChecksEnabled,
  setGlPerCallErrorChecks,
  throwOnGlBatchError,
  throwOnGlCallError,
} from './glErrorPolicy';

const NO_ERROR = 0;
const INVALID_OPERATION = 0x0502;
const OUT_OF_MEMORY = 0x0505;
const CONTEXT_LOST_WEBGL = 0x9242;

function queuedGl(errors: number[], lost = false) {
  const queue = [...errors];
  const getError = vi.fn(() => queue.shift() ?? NO_ERROR);
  const gl = { NO_ERROR, getError, isContextLost: vi.fn(() => lost) } as unknown as WebGL2RenderingContext;
  return { gl, getError, queue };
}

afterEach(() => {
  setGlPerCallErrorChecks(null);
  vi.unstubAllEnvs();
  delete (globalThis as { __GIMPSHOP_GL_ERROR_CHECKS__?: unknown }).__GIMPSHOP_GL_ERROR_CHECKS__;
});

describe('glErrorPolicy', () => {
  it('runs per-call checks in dev builds and skips them in production', () => {
    vi.stubEnv('DEV', true);
    expect(glPerCallErrorChecksEnabled()).toBe(true);
    const dev = queuedGl([OUT_OF_MEMORY]);
    expect(glCallClean(dev.gl)).toBe(false);
    expect(dev.getError).toHaveBeenCalledTimes(1);

    vi.stubEnv('DEV', false);
    expect(glPerCallErrorChecksEnabled()).toBe(false);
    const prod = queuedGl([OUT_OF_MEMORY]);
    expect(glCallClean(prod.gl)).toBe(true);
    expect(() => throwOnGlCallError(prod.gl, 'Upload')).not.toThrow();
    expect(prod.getError).not.toHaveBeenCalled();
  });

  it('turns per-call checks on in production with the debug flag or the override', () => {
    vi.stubEnv('DEV', false);
    (globalThis as { __GIMPSHOP_GL_ERROR_CHECKS__?: unknown }).__GIMPSHOP_GL_ERROR_CHECKS__ = true;
    expect(glPerCallErrorChecksEnabled()).toBe(true);
    delete (globalThis as { __GIMPSHOP_GL_ERROR_CHECKS__?: unknown }).__GIMPSHOP_GL_ERROR_CHECKS__;
    setGlPerCallErrorChecks(true);
    const { gl } = queuedGl([INVALID_OPERATION]);
    expect(() => throwOnGlCallError(gl, 'Upload')).toThrow('Upload failed with WebGL error 0x502.');
    setGlPerCallErrorChecks(false);
    vi.stubEnv('DEV', true);
    expect(glPerCallErrorChecksEnabled()).toBe(false);
  });

  it('always checks at a batch boundary and drains every queued flag', () => {
    for (const dev of [true, false]) {
      vi.stubEnv('DEV', dev);
      const { gl, getError, queue } = queuedGl([OUT_OF_MEMORY, INVALID_OPERATION]);
      expect(glBatchClean(gl)).toBe(false);
      expect(queue).toHaveLength(0);
      expect(getError).toHaveBeenCalledTimes(3);
      expect(glBatchClean(gl)).toBe(true);
      const first = queuedGl([OUT_OF_MEMORY, INVALID_OPERATION]);
      expect(() => throwOnGlBatchError(first.gl, 'Readback')).toThrow('Readback failed with WebGL error 0x505.');
    }
  });

  it('costs one getError call at a clean boundary', () => {
    vi.stubEnv('DEV', false);
    const { gl, getError } = queuedGl([]);
    expect(glBatchClean(gl)).toBe(true);
    expect(getError).toHaveBeenCalledTimes(1);
  });

  it('discards stale errors at batch start so the next batch is not blamed', () => {
    vi.stubEnv('DEV', false);
    const { gl } = queuedGl([INVALID_OPERATION, OUT_OF_MEMORY]);
    discardStaleGlErrors(gl);
    expect(glBatchClean(gl)).toBe(true);
  });

  it('stops draining once the context is lost and still reports the loss', () => {
    vi.stubEnv('DEV', false);
    const { gl, getError } = queuedGl([CONTEXT_LOST_WEBGL, CONTEXT_LOST_WEBGL, CONTEXT_LOST_WEBGL], true);
    expect(glBatchClean(gl)).toBe(false);
    expect(getError).toHaveBeenCalledTimes(1);
  });

  it('bounds a drain on a context that never clears its error', () => {
    vi.stubEnv('DEV', false);
    const getError = vi.fn(() => OUT_OF_MEMORY);
    const gl = { NO_ERROR, getError, isContextLost: () => false } as unknown as WebGL2RenderingContext;
    expect(glBatchClean(gl)).toBe(false);
    expect(getError.mock.calls.length).toBeLessThanOrEqual(16);
  });
});
