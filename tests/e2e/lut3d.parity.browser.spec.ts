import { expect, test } from '@playwright/test';

import { openFreshEditor } from './helpers';

/** Real Chromium pixel oracle; node Vitest has no WebGL2 context. */
test('Chromium 3D LUT shader interpolation matches nonlinear CPU pixels and clamped boundaries', async ({ page }) => {
  await openFreshEditor(page);
  // Retain the original Metal counterexample, then cover both admitted size
  // endpoints and exact/out-of-domain lattice boundaries with the same oracle.
  for (const size of [2, 3, 32]) {
    for (const rgb of [[0.21, 1.41, 0.37], [-0.5, 0.1, -1], [1.5, 2.1, 1], [-2, 3, 0]]) {
      const result = await page.evaluate(async ({ size, rgb }) => {
        const [{ Texture3D }, { fullscreenVertexShader }, { lut3dFragmentShader }] = await Promise.all([
          import('/src/engine/gl/texture3d.ts'), import('/src/engine/shaders/common.ts'), import('/src/engine/shaders/ops/color.ts'),
        ]);
        const canvas = document.createElement('canvas');
        const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, preserveDrawingBuffer: true });
        if (!gl || !gl.getExtension('EXT_color_buffer_float')) throw new Error('Chromium WebGL2 float targets are required for this oracle.');
        const compile = (type: number, source: string) => { const shader = gl.createShader(type)!; gl.shaderSource(shader, source); gl.compileShader(shader); if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? 'shader compile failed'); return shader; };
        const program = gl.createProgram()!; const vert = compile(gl.VERTEX_SHADER, fullscreenVertexShader); const frag = compile(gl.FRAGMENT_SHADER, lut3dFragmentShader);
        gl.attachShader(program, vert); gl.attachShader(program, frag); gl.linkProgram(program); if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'program link failed');
        const vao = gl.createVertexArray()!; gl.bindVertexArray(vao); const vertices = gl.createBuffer()!; gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 0, 0, 1, -1, 1, 0, -1, 1, 0, 1, 1, 1, 1, 1]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);
        const data = new Float32Array(size ** 3 * 3);
        for (let b = 0; b < size; b += 1) for (let g = 0; g < size; g += 1) for (let r = 0; r < size; r += 1) { const x = r / (size - 1), y = g / (size - 1), z = b / (size - 1); data.set([x * x + 0.13 * y * z, y * y + 0.17 * x * z, z * z + 0.11 * x * y], ((b * size + g) * size + r) * 3); }
        const domainMin: [number, number, number] = [-0.5, 0.1, -1]; const domainMax: [number, number, number] = [1.5, 2.1, 1]; const alpha = 0.37;
        const source = gl.createTexture()!; gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, source); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 1, 1, 0, gl.RGBA, gl.FLOAT, new Float32Array([...rgb, alpha]));
        const output = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, output); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 1, 1, 0, gl.RGBA, gl.FLOAT, null); const framebuffer = gl.createFramebuffer()!; gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, output, 0);
        const render = () => { const texture = new Texture3D(gl, size, data); gl.useProgram(program); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, source); texture.bind(1); gl.uniform1i(gl.getUniformLocation(program, 'uSource'), 0); gl.uniform1i(gl.getUniformLocation(program, 'uLut'), 1); gl.uniform3fv(gl.getUniformLocation(program, 'uDomainMin'), domainMin); gl.uniform3fv(gl.getUniformLocation(program, 'uDomainMax'), domainMax); gl.uniform1f(gl.getUniformLocation(program, 'uLutSize'), size); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); const pixel = new Float32Array(4); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, pixel); const nearest = gl.getTexParameter(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER) === gl.NEAREST && gl.getTexParameter(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER) === gl.NEAREST; texture.destroy(); return { pixel: [...pixel], nearest }; };
        const normalized = rgb.map((value, channel) => Math.max(0, Math.min(1, (value - domainMin[channel]!) / (domainMax[channel]! - domainMin[channel]!)))); const p = normalized.map((value) => value * (size - 1)); const lower = p.map(Math.floor); const upper = lower.map((value) => Math.min(size - 1, value + 1)); const f = p.map((value, channel) => value - lower[channel]!); const at = (r: number, g: number, b: number, channel: number) => data[(((b * size + g) * size + r) * 3) + channel]!;
        const cpu = [0, 1, 2].map((channel) => { const c00 = at(lower[0]!, lower[1]!, lower[2]!, channel) * (1 - f[0]!) + at(upper[0]!, lower[1]!, lower[2]!, channel) * f[0]!; const c10 = at(lower[0]!, upper[1]!, lower[2]!, channel) * (1 - f[0]!) + at(upper[0]!, upper[1]!, lower[2]!, channel) * f[0]!; const c01 = at(lower[0]!, lower[1]!, upper[2]!, channel) * (1 - f[0]!) + at(upper[0]!, lower[1]!, upper[2]!, channel) * f[0]!; const c11 = at(lower[0]!, upper[1]!, upper[2]!, channel) * (1 - f[0]!) + at(upper[0]!, upper[1]!, upper[2]!, channel) * f[0]!; return (c00 * (1 - f[1]!) + c10 * f[1]!) * (1 - f[2]!) + (c01 * (1 - f[1]!) + c11 * f[1]!) * f[2]!; });
        const rendered = render();
        // Also execute the ordinary op dispatch, document asset binding and uniform
        // setup. A directly compiled shader alone would miss an executor regression.
        const [{ OpExecutor }, { FboPool }, { FullscreenQuad }, { Texture }, { createLutAsset }] = await Promise.all([
          import('/src/engine/ops/executor.ts'), import('/src/engine/gl/fboPool.ts'),
          import('/src/engine/gl/quad.ts'), import('/src/engine/gl/texture.ts'), import('/src/model/LutAsset.ts'),
        ]);
        const formats = { internalFormat: gl.RGBA32F, format: gl.RGBA, type: gl.FLOAT };
        const pool = new FboPool(gl, formats);
        const quad = new FullscreenQuad(gl);
        const executor = new OpExecutor(gl, formats, pool, quad);
        const input = new Texture(gl, { width: 1, height: 1, ...formats });
        input.uploadPixels(new Float32Array([...rgb, alpha]));
        const asset = await createLutAsset('gpu-precision-oracle', { title: null, size, domainMin, domainMax, data });
        executor.setDocumentLutAssets({ [asset.id]: asset });
        const applied = executor.applyEffects(input, [{ id: 'lut-node', type: '3d-lut', enabled: true, params: { assetId: asset.id, digest: asset.digest } }], 1, 1);
        if (!applied.framebuffer) throw new Error('LUT executor must produce a framebuffer.');
        applied.framebuffer.bind();
        const executed = new Float32Array(4);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, executed);
        executor.release(applied);
        executor.dispose(); pool.dispose(); quad.destroy(); input.destroy();
        gl.deleteFramebuffer(framebuffer); gl.deleteTexture(output); gl.deleteTexture(source); gl.deleteBuffer(vertices); gl.deleteVertexArray(vao); gl.deleteProgram(program); gl.deleteShader(vert); gl.deleteShader(frag);
        return { ...rendered, executed: [...executed], cpu, alpha };
      }, { size, rgb });
      expect(result.nearest).toBe(true);
      for (const pixel of [result.pixel, result.executed]) {
        expect(pixel[0]).toBeCloseTo(result.cpu[0]!, 4); expect(pixel[1]).toBeCloseTo(result.cpu[1]!, 4); expect(pixel[2]).toBeCloseTo(result.cpu[2]!, 4); expect(pixel[3]).toBeCloseTo(result.alpha, 5);
      }
    }
  }
});
