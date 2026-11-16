import { matchReduceFragmentShader } from './CompositorReadback';
import { Framebuffer } from './gl/framebuffer';
import { Program } from './gl/program';
import type { FullscreenQuad } from './gl/quad';
import type { Texture } from './gl/texture';
import { waitGpuFenceAsync } from './gl/waitGpuFence';
import { colorManagementGLSL, fullscreenVertexShader } from './shaders/common';

interface VerificationPorts {
  gl: WebGL2RenderingContext;
  quad: FullscreenQuad;
  withGlState<T>(operation: () => T): T;
}

// Exhaustive GPU texel-by-texel round-trip verification for async checked layer
// and mask installs. Each output fragment inspects an 8x8 block of source texels
// so Keep never stalls on a document-sized synchronous CPU readPixels + byte scan.
const rgba8MatchFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D uInstalled;
uniform sampler2D uUpload;
uniform vec2 uSize;
uniform int uMaskAlpha8;
out vec4 outColor;
${colorManagementGLSL}
void main() {
  ivec2 size = ivec2(uSize);
  ivec2 base = ivec2(gl_FragCoord.xy) * 8;
  float ok = 1.0;
  for (int dy = 0; dy < 8; dy += 1) {
    int y = base.y + dy;
    if (y >= size.y) continue;
    int installedY = size.y - 1 - y;
    for (int dx = 0; dx < 8; dx += 1) {
      int x = base.x + dx;
      if (x >= size.x) continue;
      if (uMaskAlpha8 == 1) {
        float exp255 = floor(texelFetch(uUpload, ivec2(x, y), 0).r * 255.0 + 0.5);
        vec4 act255 = floor(texelFetch(uInstalled, ivec2(x, installedY), 0) * 255.0 + 0.5);
        vec4 diff = abs(act255 - vec4(exp255, exp255, exp255, 255.0));
        if (max(max(diff.r, diff.g), max(diff.b, diff.a)) >= 0.49) {
          ok = 0.0;
        }
      } else {
        vec4 expected = texelFetch(uUpload, ivec2(x, y), 0);
        vec4 actualLin = texelFetch(uInstalled, ivec2(x, installedY), 0);
        vec4 actualSrgb = vec4(linear_to_srgb(clamp(actualLin.rgb, 0.0, 1.0)), clamp(actualLin.a, 0.0, 1.0));
        vec4 exp255 = floor(expected * 255.0 + 0.5);
        vec4 diff = abs(actualSrgb * 255.0 - exp255);
        if (max(max(diff.r, diff.g), max(diff.b, diff.a)) >= 0.49) {
          ok = 0.0;
        }
      }
    }
  }
  outColor = vec4(ok, ok, ok, 1.0);
}
`;

export class TextureUploadVerifier {
  private rgba8MatchProgram: Program | null = null;
  private matchReduceProgram: Program | null = null;
  constructor(private readonly ports: VerificationPorts) {}

  dispose(): void {
    this.rgba8MatchProgram?.destroy();
    this.matchReduceProgram?.destroy();
  }

  async verify(
    installed: Texture,
    upload: Texture,
    width: number,
    height: number,
    maskAlpha8: boolean,
    signal?: AbortSignal,
  ): Promise<boolean> {
    const gl = this.ports.gl;
    if (signal?.aborted || gl.isContextLost()
      || installed.width !== width || installed.height !== height
      || upload.width !== width || upload.height !== height
      || typeof gl.fenceSync !== 'function' || typeof gl.getBufferSubData !== 'function') {
      return false;
    }
    let pbo: WebGLBuffer | null = null;
    let sync: WebGLSync | null = null;
    let finalCount = 0;
    try {
      this.ports.withGlState(() => {
        if (gl.getError() !== gl.NO_ERROR) throw new Error('gl-error-before-verify');
        gl.disable(gl.SCISSOR_TEST);
        gl.activeTexture(gl.TEXTURE1);
        const prevTex1 = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
        const prevPack = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
        const targets: Framebuffer[] = [];
        try {
          this.rgba8MatchProgram ??= new Program(gl, fullscreenVertexShader, rgba8MatchFragmentShader);
          let curW = Math.max(1, Math.ceil(width / 8));
          let curH = Math.max(1, Math.ceil(height / 8));
          let current = Framebuffer.create(gl, {
            width: curW, height: curH, internalFormat: gl.RGBA8, format: gl.RGBA,
            type: gl.UNSIGNED_BYTE, filter: gl.NEAREST, wrap: gl.CLAMP_TO_EDGE,
          });
          targets.push(current);
          current.bind();
          this.rgba8MatchProgram.use();
          installed.bind(0);
          upload.bind(1);
          this.rgba8MatchProgram.setUniform('uInstalled', { kind: 'sampler2D', value: 0 });
          this.rgba8MatchProgram.setUniform('uUpload', { kind: 'sampler2D', value: 1 });
          this.rgba8MatchProgram.setUniform('uSize', [width, height]);
          this.rgba8MatchProgram.setUniform('uMaskAlpha8', { kind: 'int', value: maskAlpha8 ? 1 : 0 });
          this.ports.quad.drawFullscreen(this.rgba8MatchProgram);

          while (curW > 64 || curH > 64) {
            this.matchReduceProgram ??= new Program(gl, fullscreenVertexShader, matchReduceFragmentShader);
            const nextW = Math.max(1, Math.ceil(curW / 8));
            const nextH = Math.max(1, Math.ceil(curH / 8));
            const next = Framebuffer.create(gl, {
              width: nextW, height: nextH, internalFormat: gl.RGBA8, format: gl.RGBA,
              type: gl.UNSIGNED_BYTE, filter: gl.NEAREST, wrap: gl.CLAMP_TO_EDGE,
            });
            targets.push(next);
            next.bind();
            this.matchReduceProgram.use();
            current.texture.bind(0);
            this.matchReduceProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
            this.matchReduceProgram.setUniform('uSize', [curW, curH]);
            this.ports.quad.drawFullscreen(this.matchReduceProgram);
            current = next;
            curW = nextW;
            curH = nextH;
          }

          finalCount = curW * curH;
          current.bind();
          pbo = gl.createBuffer();
          if (!pbo) throw new Error('pbo-alloc-failed');
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
          gl.bufferData(gl.PIXEL_PACK_BUFFER, finalCount * 4, gl.STREAM_READ);
          gl.readPixels(0, 0, curW, curH, gl.RGBA, gl.UNSIGNED_BYTE, 0);
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, prevPack);
          sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
          if (!sync) throw new Error('fence-failed');
          gl.flush();
          if (gl.getError() !== gl.NO_ERROR) throw new Error('gl-error-during-verify');
        } finally {
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, prevPack);
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, prevTex1);
          for (const t of targets) t.destroy();
        }
      });

      const signaled = await waitGpuFenceAsync(gl, sync!, signal);
      if (!signaled || signal?.aborted || gl.isContextLost() || finalCount <= 0) {
        return false;
      }
      const reduced = new Uint8Array(finalCount * 4);
      const prevPack = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
      try {
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
        gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, reduced);
      } finally {
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, prevPack);
      }
      if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) {
        return false;
      }
      for (let i = 0; i < reduced.length; i += 4) {
        if (reduced[i] !== 255) return false;
      }
      return true;
    } catch {
      return false;
    } finally {
      if (sync) {
        try { gl.deleteSync(sync); } catch { /* Ignore cleanup on lost context. */ }
      }
      if (pbo) {
        try { gl.deleteBuffer(pbo); } catch { /* Ignore cleanup on lost context. */ }
      }
    }
  }

}
