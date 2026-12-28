import { Framebuffer } from './framebuffer';
import { Program } from './program';
import { FullscreenQuad } from './quad';
import { Texture } from './texture';
import { makeWholeTexture } from './wholeTexture';
import { rememberedParameter } from './rememberedGlState';

const vertexShader = `#version 300 es
layout(location = 0) in vec2 aPosition;
void main() { gl_Position = vec4(aPosition, 0.0, 1.0); }`;

/**
 * The hole is Delete's (`paintCoverageFragmentShader`, mode 1) and the overlay its source-over, so a move leaves
 * exactly what Delete leaves. A pixel neither touches is copied bit for bit: Undo keeps only the tiles that differ.
 */
const fragmentShader = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D uSource;
uniform sampler2D uCoverage;
uniform ivec4 uArea;
uniform ivec2 uDelta;
uniform int uSolid;
uniform int uCut;
out vec4 outColor;

float coverageAt(ivec2 p) {
  ivec2 at = p - uArea.xy;
  if (at.x < 0 || at.y < 0 || at.x >= uArea.z || at.y >= uArea.w) return 0.0;
  return uSolid == 1 ? 1.0 : texelFetch(uCoverage, at, 0).r;
}

void main() {
  ivec2 frag = ivec2(gl_FragCoord.xy);
  int bottom = textureSize(uSource, 0).y - 1;
  outColor = texelFetch(uSource, frag, 0);
  if (uDelta == ivec2(0)) return;
  ivec2 p = ivec2(frag.x, bottom - frag.y);
  float hole = uCut == 1 ? coverageAt(p) : 0.0;
  if (hole > 0.0) outColor.a *= 1.0 - hole;
  ivec2 from = p - uDelta;
  float moved = coverageAt(from);
  if (moved <= 0.0) return;
  vec4 src = texelFetch(uSource, ivec2(from.x, bottom - from.y), 0);
  float srcA = clamp(src.a * moved, 0.0, 1.0);
  if (srcA <= 0.0) return;
  if (srcA >= 1.0) { outColor = vec4(src.rgb, 1.0); return; }
  float outA = srcA + outColor.a * (1.0 - srcA);
  outColor = vec4((src.rgb * srcA + outColor.rgb * outColor.a * (1.0 - srcA)) / outA, outA);
}`;

export interface PixelRect { readonly x: number; readonly y: number; readonly w: number; readonly h: number }

/** Draws a layer's selected pixels at another place in the same layer. All positions are top-left source pixels. */
export interface MovedPixelsPainter {
  /** Redraws `rect` of `destination` from the untouched `source`, with the area shifted by `delta`. */
  draw(source: Texture, destination: Texture, rect: PixelRect, delta: { readonly x: number; readonly y: number }): void;
  dispose(): void;
}

interface Kit { readonly program: Program; readonly quad: FullscreenQuad }
const kits = new WeakMap<WebGL2RenderingContext, Kit>();

/** Links the program ahead of the first drag. */
export function warmMovedPixels(gl: WebGL2RenderingContext): Kit {
  let kit = kits.get(gl);
  if (!kit) {
    kit = { program: new Program(gl, vertexShader, fragmentShader, 'moved-pixels'), quad: new FullscreenQuad(gl) };
    kits.set(gl, kit);
  }
  return kit;
}

/** The renderer shares this context and trusts its state between passes, so every call puts back what it changed. */
function withGlStateKept(gl: WebGL2RenderingContext, run: () => void): void {
  const framebuffer = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
  const program = gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram | null;
  const viewport = gl.getParameter(gl.VIEWPORT) as Int32Array;
  const scissor = rememberedParameter(gl, gl.SCISSOR_BOX) as Int32Array;
  const scissored = gl.isEnabled(gl.SCISSOR_TEST);
  const active = gl.getParameter(gl.ACTIVE_TEXTURE) as number;
  const alignment = gl.getParameter(gl.UNPACK_ALIGNMENT) as number;
  const units = [gl.TEXTURE0, gl.TEXTURE1].map((unit) => {
    gl.activeTexture(unit);
    return { unit, texture: gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null };
  });
  try {
    run();
  } finally {
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.useProgram(program);
    gl.viewport(viewport[0]!, viewport[1]!, viewport[2]!, viewport[3]!);
    gl.scissor(scissor[0]!, scissor[1]!, scissor[2]!, scissor[3]!);
    if (scissored) gl.enable(gl.SCISSOR_TEST);
    else gl.disable(gl.SCISSOR_TEST);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, alignment);
    for (const { unit, texture } of units) {
      gl.activeTexture(unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
    }
    gl.activeTexture(active);
  }
}

/** `coverage` is one byte per pixel of `area`; null means all of it is fully selected. `cut` leaves a hole where the pixels were. */
export function createMovedPixelsPainter(
  gl: WebGL2RenderingContext, area: PixelRect, coverage: Uint8Array | null, cut: boolean,
): MovedPixelsPainter {
  const { program, quad } = warmMovedPixels(gl);
  let mask: Texture | null = null;
  if (coverage) {
    withGlStateKept(gl, () => {
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      mask = makeWholeTexture(gl, (keep) => keep(new Texture(gl, {
        width: area.w, height: area.h, internalFormat: gl.R8, format: gl.RED, type: gl.UNSIGNED_BYTE,
      })).uploadPixels(coverage));
    });
  }
  return {
    draw: (source, destination, rect, delta) => withGlStateKept(gl, () => {
      const target = new Framebuffer(gl, destination);
      try {
        target.bind();
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(rect.x, destination.height - rect.y - rect.h, rect.w, rect.h);
        program.use();
        source.bind(0);
        (mask ?? source).bind(1);
        program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
        program.setUniform('uCoverage', { kind: 'sampler2D', value: 1 });
        // Program has no integer vectors.
        gl.uniform4i(gl.getUniformLocation(program.handle, 'uArea'), area.x, area.y, area.w, area.h);
        gl.uniform2i(gl.getUniformLocation(program.handle, 'uDelta'), delta.x, delta.y);
        program.setUniform('uSolid', { kind: 'int', value: coverage ? 0 : 1 });
        program.setUniform('uCut', { kind: 'int', value: cut ? 1 : 0 });
        quad.drawFullscreen(program);
      } finally {
        target.destroy();
      }
    }),
    dispose: () => { mask?.destroy(); mask = null; },
  };
}
