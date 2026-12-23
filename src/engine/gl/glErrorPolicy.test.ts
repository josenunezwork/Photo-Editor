import { describe, expect, it } from 'vitest';
import { discardStaleGlErrors, glBatchClean, glWorkAccepted } from './glErrorPolicy';
import { TextureRefusedError } from './textureRefusedError';

const OUT_OF_MEMORY = 0x0505;

function errorQueue() {
  const pending: number[] = [];
  const gl = { NO_ERROR: 0, getError: () => pending.shift() ?? 0, isContextLost: () => false } as unknown as WebGL2RenderingContext;
  return { gl, pending };
}

describe('glWorkAccepted', () => {
  it('refuses work that left an error or got no texture, and leaves nothing behind for the next check', () => {
    const { gl, pending } = errorQueue();
    expect(glWorkAccepted(gl, () => {})).toBe(true);
    expect(glWorkAccepted(gl, () => { pending.push(OUT_OF_MEMORY); })).toBe(false);
    expect(glWorkAccepted(gl, () => { pending.push(OUT_OF_MEMORY); throw new TextureRefusedError(); })).toBe(false);
    expect(glWorkAccepted(gl, () => { throw new TextureRefusedError(); })).toBe(false);
    expect(glBatchClean(gl)).toBe(true);
  });

  it('throws a fault in the work on, and still reports an earlier error to the batch it belongs to', () => {
    const { gl, pending } = errorQueue();
    pending.push(OUT_OF_MEMORY);
    expect(() => glWorkAccepted(gl, () => { throw new TypeError('fault'); })).toThrow('fault');
    expect(glBatchClean(gl)).toBe(false);
  });

  it('does not take an earlier error for its own, and still reports it to the batch it belongs to', () => {
    const { gl, pending } = errorQueue();
    pending.push(OUT_OF_MEMORY);
    expect(glWorkAccepted(gl, () => {})).toBe(true);
    expect(glWorkAccepted(gl, () => {})).toBe(true);
    expect(glBatchClean(gl)).toBe(false);
    expect(glBatchClean(gl)).toBe(true);
    pending.push(OUT_OF_MEMORY);
    glWorkAccepted(gl, () => {});
    discardStaleGlErrors(gl);
    expect(glBatchClean(gl)).toBe(true);
  });
});
