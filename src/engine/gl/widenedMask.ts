import type { Texture } from './texture';

/**
 * Fills the room that `wide` has round `narrow` with the values at the narrow mask's edge; what the mask itself says
 * is copied as it is. A layer that grows then looks the same: a feather already reads the edge value past the edge, and
 * a mask that hides at an edge goes on hiding there. `left` and `top` are the room before the narrow mask, in pixels;
 * below zero that much of it is cut off.
 */
export function continueMaskPastEdges(gl: WebGL2RenderingContext, narrow: Texture, wide: Texture, left: number, top: number): void {
  const foot = wide.height - top - narrow.height;
  // Where a span lies in `wide`, and the pixels of `narrow` stretched over it. Textures run bottom up.
  const spans = (before: number, own: number, whole: number) => [
    { at: 0, end: Math.min(whole, before), from: 0, to: 1 },
    { at: Math.max(0, before), end: Math.min(whole, before + own), from: Math.max(0, -before), to: Math.min(whole, before + own) - before },
    { at: Math.max(0, before + own), end: whole, from: own - 1, to: own },
  ].filter((span) => span.end > span.at);
  const readBefore = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
  const drawBefore = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
  const scissored = gl.isEnabled(gl.SCISSOR_TEST);
  const read = gl.createFramebuffer();
  const draw = gl.createFramebuffer();
  try {
    // A blit is cut to the scissor box.
    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, read);
    gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, narrow.handle, 0);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, draw);
    gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, wide.handle, 0);
    for (const x of spans(left, narrow.width, wide.width)) {
      for (const y of spans(foot, narrow.height, wide.height)) {
        gl.blitFramebuffer(x.from, y.from, x.to, y.to, x.at, y.at, x.end, y.end, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      }
    }
  } finally {
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, readBefore);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, drawBefore);
    if (scissored) gl.enable(gl.SCISSOR_TEST);
    gl.deleteFramebuffer(read);
    gl.deleteFramebuffer(draw);
  }
}
