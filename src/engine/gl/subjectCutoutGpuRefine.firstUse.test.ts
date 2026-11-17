import { afterEach, expect, it, vi } from 'vitest';

const color = vi.hoisted(() => ({ ready: false, reads: 0 }));
vi.mock('@/engine/shaders/common', () => ({
  get colorManagementGLSL() {
    color.reads += 1;
    if (!color.ready) throw new Error('renderer has not initialized');
    return 'vec3 linear_to_srgb(vec3 c) { return c; }';
  },
}));
vi.mock('./creativePartnerCaptureLease', () => ({
  withCreativePartnerCaptureGlStateV1: (_gl: WebGL2RenderingContext, work: () => unknown) => work(),
}));
afterEach(() => { vi.resetModules(); color.ready = false; color.reads = 0; });

it('does not read renderer shader imports until the first subject-refinement request', async () => {
  const { createSubjectCutoutGpuRefiner } = await import('./subjectCutoutGpuRefine');
  const gl = {
    isContextLost: () => false,
    createVertexArray: () => null,
    createShader: () => null,
    createProgram: () => null,
  } as unknown as WebGL2RenderingContext;
  const refiner = createSubjectCutoutGpuRefiner(gl);
  expect(color.reads).toBe(0);
  color.ready = true;
  refiner.warm();
  expect(color.reads).toBe(2);
  refiner.dispose();
});
