import type { Selection } from '@/model/Selection';
import type { RefinementViewMode } from '@/lib/selection/refinementMask';

const vertex = `#version 300 es
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  gl_Position = vec4(p, 0.0, 1.0);
}`;
const fragment = `#version 300 es
precision highp float;
uniform sampler2D uMask;
uniform vec2 uScreen;
uniform vec2 uSize;
uniform vec2 uPan;
uniform vec2 uZoom;
uniform float uDpr;
uniform float uPhase;
uniform int uMode;
out vec4 color;
float coverage(vec2 p) {
  if (any(lessThan(p, vec2(0.0))) || any(greaterThanEqual(p, uSize))) return 0.0;
  return texelFetch(uMask, min(textureSize(uMask, 0) - 1, ivec2(p / uSize * vec2(textureSize(uMask, 0)))), 0).r;
}
void main() {
  vec2 screen = vec2(gl_FragCoord.x, uScreen.y - gl_FragCoord.y);
  vec2 p = (screen - uPan) / uZoom;
  if (any(lessThan(p, vec2(0.0))) || any(greaterThanEqual(p, uSize))) { color = vec4(0.0); return; }
  float a = coverage(p);
  if (uMode == 4) { color = vec4(vec3(a), 1.0); return; }
  if (uMode == 1) { color = vec4(1.0, 0.0, 0.0, (1.0-a)*0.5); return; }
  if (uMode == 2 || uMode == 3) { color = vec4(vec3(uMode == 3 ? 1.0 : 0.0), 1.0-a); return; }
  vec2 stepVec = max(vec2(1.0), 1.0 / uZoom);
  bool inside = a >= 0.5;
  bool rightIn = coverage(p+vec2(stepVec.x,0.0)) >= 0.5;
  bool leftIn = coverage(p-vec2(stepVec.x,0.0)) >= 0.5;
  bool downIn = coverage(p+vec2(0.0,stepVec.y)) >= 0.5;
  bool upIn = coverage(p-vec2(0.0,stepVec.y)) >= 0.5;
  bool edge = inside != rightIn || inside != downIn || inside != leftIn || inside != upIn;
  vec2 cssPx = screen / max(1.0, uDpr);
  float coord = (leftIn == inside && rightIn == inside)
    ? cssPx.x
    : (upIn == inside && downIn == inside)
      ? cssPx.y
      : (cssPx.x + cssPx.y) * 0.5;
  float dash = mod(floor((coord + uPhase) / 4.0), 2.0);
  color = edge ? vec4(vec3(dash),1.0) : vec4(0.0);
}`;

const UNIFORMS = ['uScreen', 'uSize', 'uPan', 'uZoom', 'uDpr', 'uPhase', 'uMode'] as const;

/** A private display context samples exact coverage without compositing or reading photo pixels. */
export function createSelectionRefinementPreview(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, preserveDrawingBuffer: true });
  if (!gl) throw new Error('WebGL2 unavailable');
  const shaders: WebGLShader[] = [];
  const program = gl.createProgram();
  const texture = gl.createTexture();
  const vao = gl.createVertexArray();
  if (!program || !texture || !vao) {
    // The delete calls accept null, so this releases whichever allocations did succeed.
    gl.deleteProgram(program); gl.deleteTexture(texture); gl.deleteVertexArray(vao);
    throw new Error('Preview allocation failed');
  }
  try {
    for (const [type, code] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(type);
      if (!shader) throw new Error('Preview shader allocation failed');
      shaders.push(shader);
      gl.shaderSource(shader, code); gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? 'Preview shader failed');
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('Preview program failed');
  } catch (error) {
    gl.deleteProgram(program); gl.deleteTexture(texture); gl.deleteVertexArray(vao);
    throw error;
  } finally { shaders.forEach((shader) => gl.deleteShader(shader)); }
  gl.useProgram(program); gl.bindVertexArray(vao);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  // Looked up once: a still view draws rarely, but marching ants draw every frame.
  const uniform = Object.fromEntries(UNIFORMS.map((name) => [name, gl.getUniformLocation(program, name)])) as
    Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;
  let uploaded: Selection | null = null;
  return {
    lost: () => gl.isContextLost(),
    draw(
      mask: Selection,
      mode: RefinementViewMode,
      viewport: { panX: number; panY: number; zoom: number; zoomY?: number; dpr?: number },
      phase: number,
      documentSize: { width: number; height: number } = mask,
    ) {
      if (uploaded !== mask) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, mask.width, mask.height, 0, gl.RED, gl.FLOAT, mask.data);
        if (gl.getError() !== gl.NO_ERROR) throw new Error('Preview mask upload failed');
        uploaded = mask;
      }
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(uniform.uScreen, canvas.width, canvas.height);
      gl.uniform2f(uniform.uSize, documentSize.width, documentSize.height);
      gl.uniform2f(uniform.uPan, viewport.panX, viewport.panY);
      gl.uniform2f(uniform.uZoom, viewport.zoom, viewport.zoomY ?? viewport.zoom);
      gl.uniform1f(uniform.uDpr, viewport.dpr ?? 1);
      gl.uniform1f(uniform.uPhase, phase);
      gl.uniform1i(uniform.uMode, ['ants', 'overlay', 'black', 'white', 'mask'].indexOf(mode));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    /** Ends the canvas's use: its context is released now instead of whenever the element is collected. */
    dispose() {
      uploaded = null;
      gl.deleteProgram(program); gl.deleteTexture(texture); gl.deleteVertexArray(vao);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
