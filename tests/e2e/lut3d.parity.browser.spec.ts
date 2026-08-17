import { expect, test } from '@playwright/test';

import { openFreshEditor } from './helpers';

/** Real Chromium pixel oracle; node Vitest has no WebGL2 context. */
test('Chromium 3D LUT hardware and manual interpolation match nonlinear CPU pixels', async ({ page }) => {
  await openFreshEditor(page);
  const result = await page.evaluate(async () => {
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
    const size = 3; const data = new Float32Array(size ** 3 * 3);
    for (let b = 0; b < size; b += 1) for (let g = 0; g < size; g += 1) for (let r = 0; r < size; r += 1) { const x = r / 2, y = g / 2, z = b / 2; data.set([x * x + 0.13 * y * z, y * y + 0.17 * x * z, z * z + 0.11 * x * y], ((b * size + g) * size + r) * 3); }
    const domainMin: [number, number, number] = [-0.5, 0.1, -1]; const domainMax: [number, number, number] = [1.5, 2.1, 1]; const rgb: [number, number, number] = [0.21, 1.41, 0.37]; const alpha = 0.37;
    const source = gl.createTexture()!; gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, source); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 1, 1, 0, gl.RGBA, gl.FLOAT, new Float32Array([...rgb, alpha]));
    const output = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, output); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 1, 1, 0, gl.RGBA, gl.FLOAT, null); const framebuffer = gl.createFramebuffer()!; gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, output, 0);
    const render = (forceManualInterpolation: boolean) => { const texture = new Texture3D(gl, size, data, { forceManualInterpolation }); gl.useProgram(program); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, source); texture.bind(1); gl.uniform1i(gl.getUniformLocation(program, 'uSource'), 0); gl.uniform1i(gl.getUniformLocation(program, 'uLut'), 1); gl.uniform3fv(gl.getUniformLocation(program, 'uDomainMin'), domainMin); gl.uniform3fv(gl.getUniformLocation(program, 'uDomainMax'), domainMax); gl.uniform1f(gl.getUniformLocation(program, 'uLutSize'), size); gl.uniform1i(gl.getUniformLocation(program, 'uManualInterpolation'), forceManualInterpolation ? 1 : 0); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); const pixel = new Float32Array(4); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, pixel); texture.destroy(); return [...pixel]; };
    const normalized = rgb.map((value, channel) => Math.max(0, Math.min(1, (value - domainMin[channel]!) / (domainMax[channel]! - domainMin[channel]!)))); const p = normalized.map((value) => value * 2); const lower = p.map(Math.floor); const upper = lower.map((value) => Math.min(2, value + 1)); const f = p.map((value, channel) => value - lower[channel]!); const at = (r: number, g: number, b: number, channel: number) => data[(((b * size + g) * size + r) * 3) + channel]!;
    const cpu = [0, 1, 2].map((channel) => { const c00 = at(lower[0]!, lower[1]!, lower[2]!, channel) * (1 - f[0]!) + at(upper[0]!, lower[1]!, lower[2]!, channel) * f[0]!; const c10 = at(lower[0]!, upper[1]!, lower[2]!, channel) * (1 - f[0]!) + at(upper[0]!, upper[1]!, lower[2]!, channel) * f[0]!; const c01 = at(lower[0]!, lower[1]!, upper[2]!, channel) * (1 - f[0]!) + at(upper[0]!, lower[1]!, upper[2]!, channel) * f[0]!; const c11 = at(lower[0]!, upper[1]!, upper[2]!, channel) * (1 - f[0]!) + at(upper[0]!, upper[1]!, upper[2]!, channel) * f[0]!; return (c00 * (1 - f[1]!) + c10 * f[1]!) * (1 - f[2]!) + (c01 * (1 - f[1]!) + c11 * f[1]!) * f[2]!; });
    const actualFallback = new Texture3D(gl, size, data).manualInterpolation; const hardware = render(false); const manual = render(true);
    gl.deleteFramebuffer(framebuffer); gl.deleteTexture(output); gl.deleteTexture(source); gl.deleteBuffer(vertices); gl.deleteVertexArray(vao); gl.deleteProgram(program); gl.deleteShader(vert); gl.deleteShader(frag);
    return { actualFallback, extensionMissing: gl.getExtension('OES_texture_float_linear') === null, cpu, hardware, manual, alpha };
  });
  expect(result.actualFallback).toBe(result.extensionMissing);
  for (const pixel of [result.hardware, result.manual]) { expect(pixel[0]).toBeCloseTo(result.cpu[0]!, 4); expect(pixel[1]).toBeCloseTo(result.cpu[1]!, 4); expect(pixel[2]).toBeCloseTo(result.cpu[2]!, 4); expect(pixel[3]).toBeCloseTo(result.alpha, 5); }
});
