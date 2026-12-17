import { matchReduceFragmentShader, rgba8MatchFragmentShader } from './CompositorReadback';
import { Framebuffer } from './gl/framebuffer';
import { Program } from './gl/program';
import { glBatchClean, glCallClean } from './gl/glErrorPolicy';
import type { FullscreenQuad } from './gl/quad';
import type { Texture } from './gl/texture';
import { waitGpuFenceAsync } from './gl/waitGpuFence';
import { fullscreenVertexShader } from './shaders/common';

interface VerificationPorts {
  gl: WebGL2RenderingContext;
  quad: FullscreenQuad;
  withGlState<T>(operation: () => T): T;
}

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
        // A pending error may come from the upload being verified: refuse, never discard. Production finds it at
        // the boundary before the fence instead of paying a GPU sync here.
        if (!glCallClean(gl)) throw new Error('gl-error-before-verify');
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
          if (!glBatchClean(gl)) throw new Error('gl-error-during-verify');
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
      if (gl.isContextLost() || !glBatchClean(gl)) {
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
