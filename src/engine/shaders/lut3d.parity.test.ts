import { describe, expect, it } from 'vitest';

import { createLutAsset } from '@/model/LutAsset';
import { sampleLut3d } from '@/lib/pixelOps/lut3d';
import { fullscreenVertexShader } from './common';
import { lut3dFragmentShader } from './ops/color';

const EPSILON = 2e-5;

function webgl2(): WebGL2RenderingContext | null {
  try {
    const canvas = globalThis.document?.createElement('canvas');
    const gl = canvas?.getContext('webgl2', { alpha: true, antialias: false, preserveDrawingBuffer: false });
    return gl && gl.getExtension('EXT_color_buffer_float') ? gl : null;
  } catch { return null; }
}

function shader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const value = gl.createShader(type)!;
  gl.shaderSource(value, source); gl.compileShader(value);
  if (!gl.getShaderParameter(value, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(value) ?? 'shader compile failed');
  return value;
}

function render(gl: WebGL2RenderingContext, asset: Awaited<ReturnType<typeof createLutAsset>>, rgb: readonly [number, number, number], alpha: number, manual: boolean): Float32Array {
  const program = gl.createProgram()!;
  const vert = shader(gl, gl.VERTEX_SHADER, fullscreenVertexShader);
  const frag = shader(gl, gl.FRAGMENT_SHADER, lut3dFragmentShader);
  gl.attachShader(program, vert); gl.attachShader(program, frag); gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'link failed');
  const vao = gl.createVertexArray()!; gl.bindVertexArray(vao);
  const vertices = gl.createBuffer()!; gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 0, 0, 1, -1, 1, 0, -1, 1, 0, 1, 1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
  gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);
  const source = gl.createTexture()!; gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, source);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 1, 1, 0, gl.RGBA, gl.FLOAT, new Float32Array([...rgb, alpha]));
  const lut = gl.createTexture()!; gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_3D, lut);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, manual ? gl.NEAREST : gl.LINEAR); gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, manual ? gl.NEAREST : gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
  gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB32F, asset.size, asset.size, asset.size, 0, gl.RGB, gl.FLOAT, asset.data);
  const out = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, out); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 1, 1, 0, gl.RGBA, gl.FLOAT, null);
  const fbo = gl.createFramebuffer()!; gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, out, 0);
  gl.useProgram(program);
  gl.uniform1i(gl.getUniformLocation(program, 'uSource'), 0); gl.uniform1i(gl.getUniformLocation(program, 'uLut'), 1);
  gl.uniform3fv(gl.getUniformLocation(program, 'uDomainMin'), asset.domainMin); gl.uniform3fv(gl.getUniformLocation(program, 'uDomainMax'), asset.domainMax);
  gl.uniform1f(gl.getUniformLocation(program, 'uLutSize'), asset.size); gl.uniform1i(gl.getUniformLocation(program, 'uManualInterpolation'), manual ? 1 : 0);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  const result = new Float32Array(4); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, result);
  gl.deleteFramebuffer(fbo); gl.deleteTexture(out); gl.deleteTexture(lut); gl.deleteTexture(source); gl.deleteBuffer(vertices); gl.deleteVertexArray(vao); gl.deleteProgram(program); gl.deleteShader(vert); gl.deleteShader(frag);
  return result;
}

const gl = webgl2();
describe.skipIf(gl === null)('3D LUT GPU↔CPU parity (real WebGL2)', () => {
  it('matches nonlinear off-grid domain-normalized CPU sampling and preserves alpha in both paths', async () => {
    const data = new Float32Array(81);
    for (let b = 0; b < 3; b += 1) for (let g = 0; g < 3; g += 1) for (let r = 0; r < 3; r += 1) {
      const x = r / 2, y = g / 2, z = b / 2;
      data.set([x * x + 0.13 * y * z, y * y + 0.17 * x * z, z * z + 0.11 * x * y], ((b * 3 + g) * 3 + r) * 3);
    }
    const asset = await createLutAsset('lut-gpu-oracle', { title: null, size: 3, domainMin: [-0.5, 0.1, -1], domainMax: [1.5, 2.1, 1], data });
    const rgb: [number, number, number] = [0.21, 1.41, 0.37]; const alpha = 0.37;
    const cpu = sampleLut3d(asset, rgb);
    for (const manual of [false, true]) {
      const gpu = render(gl!, asset, rgb, alpha, manual);
      expect(gpu[0]).toBeCloseTo(cpu[0]!, 4); expect(gpu[1]).toBeCloseTo(cpu[1]!, 4); expect(gpu[2]).toBeCloseTo(cpu[2]!, 4);
      expect(gpu[3]).toBeCloseTo(alpha, 5);
      expect(Math.max(...cpu.map((value, index) => Math.abs(gpu[index]! - value)))).toBeLessThan(EPSILON);
    }
  });
});
