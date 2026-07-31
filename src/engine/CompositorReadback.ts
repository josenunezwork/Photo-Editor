import { checkedRgba8BufferByteLength } from '@/lib/dimensions';

import { Framebuffer } from './gl/framebuffer';
import { Program } from './gl/program';
import { FullscreenQuad } from './gl/quad';
import { Texture } from './gl/texture';
import { colorManagementGLSL, fullscreenVertexShader } from './shaders/common';

export interface ReadbackPixels {
  width: number;
  height: number;
  data: Uint8Array;
}

const thumbnailFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform int uMaskOnly;
out vec4 outColor;
${colorManagementGLSL}
void main() {
  vec4 source = texture(uSource, vec2(vUv.x, 1.0 - vUv.y));
  outColor = uMaskOnly == 1
    ? vec4(vec3(source.r), 1.0)
    : vec4(linear_to_srgb(clamp(source.rgb, 0.0, 1.0)), source.a);
}
`;

/** Owns the incidental GPU-to-CPU and Canvas2D encoding boundary. */
export class CompositorReadback {
  private readonly thumbnailProgram: Program;

  constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly quad: FullscreenQuad,
  ) {
    this.thumbnailProgram = new Program(gl, fullscreenVertexShader, thumbnailFragmentShader);
  }

  dispose(): void {
    this.thumbnailProgram.destroy();
  }

  readTextureSrgb(texture: Texture, width: number, height: number, maskOnly: boolean): ReadbackPixels {
    const data = new Uint8Array(checkedRgba8BufferByteLength(width, height, 'Readback image'));
    this.withGlState(() => {
      this.assertNoGlError('before texture readback');
      this.gl.disable(this.gl.SCISSOR_TEST);
      const target = Framebuffer.create(this.gl, {
        width, height, internalFormat: this.gl.RGBA8, format: this.gl.RGBA,
        type: this.gl.UNSIGNED_BYTE, filter: this.gl.NEAREST, wrap: this.gl.CLAMP_TO_EDGE,
      });
      try {
        target.bind();
        this.renderThumbnail(texture, maskOnly);
        this.gl.readPixels(0, 0, width, height, this.gl.RGBA, this.gl.UNSIGNED_BYTE, data);
        this.assertNoGlError('during texture readback');
      } finally {
        target.destroy();
      }
    });
    return { width, height, data };
  }

  captureThumbnail(texture: Texture, maskOnly: boolean, width: number, height: number): string | null {
    const pixels = new Uint8ClampedArray(width * height * 4);
    this.withGlState(() => {
      const target = Framebuffer.create(this.gl, {
        width, height, internalFormat: this.gl.RGBA8, format: this.gl.RGBA,
        type: this.gl.UNSIGNED_BYTE, filter: this.gl.LINEAR, wrap: this.gl.CLAMP_TO_EDGE,
      });
      try {
        target.bind();
        this.renderThumbnail(texture, maskOnly);
        this.gl.readPixels(0, 0, width, height, this.gl.RGBA, this.gl.UNSIGNED_BYTE, pixels);
      } finally {
        target.destroy();
      }
    });
    const flipped = new Uint8ClampedArray(pixels.length);
    const rowBytes = width * 4;
    for (let y = 0; y < height; y += 1) flipped.set(pixels.subarray(y * rowBytes, (y + 1) * rowBytes), (height - 1 - y) * rowBytes);
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.putImageData(new ImageData(flipped, width, height), 0, 0);
    return canvas.toDataURL('image/png');
  }

  private renderThumbnail(texture: Texture, maskOnly: boolean): void {
    this.thumbnailProgram.use();
    texture.bind(0);
    this.thumbnailProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    this.thumbnailProgram.setUniform('uMaskOnly', { kind: 'int', value: maskOnly ? 1 : 0 });
    this.quad.drawFullscreen(this.thumbnailProgram);
  }

  private assertNoGlError(stage: string): void {
    if (this.gl.getError() !== this.gl.NO_ERROR) throw new Error(`WebGL error ${stage}.`);
  }

  private withGlState<T>(operation: () => T): T {
    const gl = this.gl;
    const framebuffer = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    const program = gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram | null;
    const activeTexture = gl.getParameter(gl.ACTIVE_TEXTURE) as number;
    const activeTextureBinding = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
    if (activeTexture !== gl.TEXTURE0) gl.activeTexture(gl.TEXTURE0);
    const texture0 = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
    if (activeTexture !== gl.TEXTURE0) gl.activeTexture(activeTexture);
    const viewport = gl.getParameter(gl.VIEWPORT) as Int32Array;
    const scissor = gl.getParameter(gl.SCISSOR_BOX) as Int32Array;
    const scissorEnabled = gl.isEnabled(gl.SCISSOR_TEST);
    try { return operation(); } finally {
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer); gl.useProgram(program);
      gl.viewport(viewport[0], viewport[1], viewport[2], viewport[3]); gl.scissor(scissor[0], scissor[1], scissor[2], scissor[3]);
      if (scissorEnabled) gl.enable(gl.SCISSOR_TEST); else gl.disable(gl.SCISSOR_TEST);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texture0);
      gl.activeTexture(activeTexture); gl.bindTexture(gl.TEXTURE_2D, activeTextureBinding);
    }
  }
}
