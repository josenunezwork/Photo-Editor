import type { PixelBuffer } from '@/lib/export/exportFormats';
import { glBatchClean } from './gl/glErrorPolicy';
import { readPixelsThroughBuffer } from './gl/readPixelsThroughBuffer';

/** Reads the decoder's sRGB bitmap without a premultiplied Canvas2D round trip. */
export function readExportBitmapPixels(bitmap: ImageBitmap): PixelBuffer {
  const { width, height } = bitmap;
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const gl = canvas.getContext('webgl2', { premultipliedAlpha: false });
  if (!gl) throw new Error('WebGL2 is required to prepare this export.');
  const texture = gl.createTexture(), frame = gl.createFramebuffer();
  try {
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('The export pixels could not be read.');
    const data = new Uint8Array(width * height * 4);
    readPixelsThroughBuffer(gl, 0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, data);
    if (!glBatchClean(gl)) throw new Error('The export pixels could not be read.');
    return { width, height, data };
  } finally {
    gl.deleteFramebuffer(frame); gl.deleteTexture(texture);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
