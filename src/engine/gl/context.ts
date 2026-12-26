import { APP_NAME } from '@/lib/brand';

export interface GLCaps {
  colorBufferFloat: boolean;
  maxTextureSize: number;
}

export interface GLTextureFormats {
  internalFormat: number;
  format: number;
  type: number;
}

export interface GLContext {
  gl: WebGL2RenderingContext;
  caps: GLCaps;
  formats: GLTextureFormats;
}

export function createGL(canvas: HTMLCanvasElement | OffscreenCanvas): GLContext {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    premultipliedAlpha: false,
    antialias: false,
    preserveDrawingBuffer: false,
    depth: false,
    stencil: false,
  }) as WebGL2RenderingContext | null;

  if (!gl) {
    // The canvas compares this sentence (WEBGL2_REQUIRED_SENTENCE in engineErrorCopy.ts) and tells the person what to do.
    throw new Error(`WebGL2 is required for ${APP_NAME}.`);
  }

  const colorBufferFloat = gl.getExtension('EXT_color_buffer_float') !== null;
  const maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;

  gl.disable(gl.DEPTH_TEST);
  gl.disable(gl.STENCIL_TEST);
  gl.disable(gl.BLEND);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);

  return {
    gl,
    caps: {
      colorBufferFloat,
      maxTextureSize,
    },
    formats: {
      internalFormat: colorBufferFloat ? gl.RGBA16F : gl.RGBA8,
      format: gl.RGBA,
      type: colorBufferFloat ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE,
    },
  };
}
