import { glWorkAccepted, holdGlError } from './glErrorPolicy';
import { rememberedParameter } from './rememberedGlState';

/** Below this the round trip is all there is to a read, and a buffer only adds to it. */
const MIN_BYTES = 256 * 1024;

/**
 * `gl.readPixels` into memory, for reads that may be large. The browser takes 130 ms to hand over 29 MB read straight into
 * memory and 4 ms for the same bytes by way of a buffer on the graphics card (Chrome on a Mac, 28 December 2026), and the
 * page stands still meanwhile. Same arguments, same bytes; what the buffer cannot take is read the plain way.
 */
export function readPixelsThroughBuffer(
  gl: WebGL2RenderingContext,
  x: number,
  y: number,
  width: number,
  height: number,
  format: number,
  type: number,
  into: ArrayBufferView,
): void {
  const plain = () => { gl.readPixels(x, y, width, height, format, type, into); };
  if (into.byteLength < MIN_BYTES || typeof gl.getBufferSubData !== 'function' || gl.isContextLost() || !fillsExactly(gl, width, height, format, type, into)) { plain(); return; }
  const buffer = gl.createBuffer();
  if (!buffer) { plain(); return; }
  const previous = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
  let accepted = false;
  try {
    accepted = glWorkAccepted(gl, () => {
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
      gl.bufferData(gl.PIXEL_PACK_BUFFER, into.byteLength, gl.STREAM_READ);
      gl.readPixels(x, y, width, height, format, type, 0);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, into);
    });
  } finally {
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, previous);
    gl.deleteBuffer(buffer);
  }
  // No room for the buffer, or a read the card refuses either way: the plain read then leaves its own error.
  if (!accepted) plain();
  // A lost card says so only once, and the check above may have been who it told.
  if (gl.isContextLost()) holdGlError(gl, gl.CONTEXT_LOST_WEBGL);
}

/** Whether the read fills `into` to its last byte, with no gaps between the rows: a buffer would overwrite those. */
function fillsExactly(gl: WebGL2RenderingContext, width: number, height: number, format: number, type: number, into: ArrayBufferView): boolean {
  const channels = format === gl.RGBA || format === gl.RGBA_INTEGER ? 4 : format === gl.RED ? 1 : 0;
  const bytes = type === gl.UNSIGNED_BYTE ? 1 : type === gl.HALF_FLOAT ? 2 : type === gl.FLOAT || type === gl.UNSIGNED_INT ? 4 : 0;
  const row = width * channels * bytes;
  return row > 0 && row * height === into.byteLength && row % (rememberedParameter(gl, gl.PACK_ALIGNMENT) as number) === 0
    && [gl.PACK_ROW_LENGTH, gl.PACK_SKIP_ROWS, gl.PACK_SKIP_PIXELS].every(field => !rememberedParameter(gl, field));
}
