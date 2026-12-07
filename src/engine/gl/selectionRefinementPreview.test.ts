import { describe, expect, it, vi } from 'vitest';
import { createSelectionRefinementPreview } from './selectionRefinementPreview';

function previewHarness(missing: 'program' | 'texture' | 'vao') {
  const program = { label: 'program' } as unknown as WebGLProgram;
  const texture = { label: 'texture' } as unknown as WebGLTexture;
  const vao = { label: 'vao' } as unknown as WebGLVertexArrayObject;
  const gl = {
    createProgram: vi.fn(() => (missing === 'program' ? null : program)),
    createTexture: vi.fn(() => (missing === 'texture' ? null : texture)),
    createVertexArray: vi.fn(() => (missing === 'vao' ? null : vao)),
    deleteProgram: vi.fn(),
    deleteTexture: vi.fn(),
    deleteVertexArray: vi.fn(),
  };
  const canvas = { getContext: () => gl } as unknown as HTMLCanvasElement;
  return { canvas, gl, program, texture, vao };
}

describe('createSelectionRefinementPreview', () => {
  it.each(['program', 'texture', 'vao'] as const)('releases what it allocated when the %s cannot be created', (missing) => {
    const { canvas, gl, program, texture, vao } = previewHarness(missing);

    expect(() => createSelectionRefinementPreview(canvas)).toThrow('Preview allocation failed');

    if (missing !== 'program') expect(gl.deleteProgram).toHaveBeenCalledWith(program);
    if (missing !== 'texture') expect(gl.deleteTexture).toHaveBeenCalledWith(texture);
    if (missing !== 'vao') expect(gl.deleteVertexArray).toHaveBeenCalledWith(vao);
  });
});
