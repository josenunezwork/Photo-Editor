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

export function createGL(canvas: HTMLCanvasElement): GLContext {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    premultipliedAlpha: false,
    antialias: false,
    preserveDrawingBuffer: false,
    depth: false,
    stencil: false,
  });

  if (!gl) {
    throw new Error('WebGL2 is required for GIMPshop Web.');
  }

  const colorBufferFloat = gl.getExtension('EXT_color_buffer_float') !== null;
  const maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;

  gl.disable(gl.DEPTH_TEST);
  gl.disable(gl.STENCIL_TEST);
  gl.disable(gl.BLEND);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);

  if (!colorBufferFloat) {
    console.warn('EXT_color_buffer_float unavailable; falling back to RGBA8 layer and accumulator textures.');
  }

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
