import { noteDeletedHandle } from './keptGlState';
import { assertValidTextureDimensions } from './texture';

/** Minimal owned WebGL2 3D texture. LUT payloads are linear RGB float triples. */
export class Texture3D {
  private readonly gl: WebGL2RenderingContext;
  readonly handle: WebGLTexture;
  readonly size: number;

  constructor(gl: WebGL2RenderingContext, size: number, data: Float32Array) {
    assertValidTextureDimensions(size, size, '3D LUT texture');
    if (data.length !== size * size * size * 3) throw new Error('3D LUT texture data has an invalid length.');
    const handle = gl.createTexture();
    if (!handle) throw new Error('Unable to create WebGL 3D texture.');
    this.gl = gl;
    this.handle = handle;
    this.size = size;
    this.bind(0);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    // Snapshot before upload.  Callers normally receive LutAsset.data through a
    // defensive getter, but this low-level owner must remain safe when used by
    // archive/runtime code directly too.
    const immutableData = data.slice();
    // Hardware float filtering can quantize interpolation weights even when
    // OES_texture_float_linear exists. The LUT shader interpolates exact texels
    // in highp arithmetic so color precision does not depend on the driver.
    const filter = gl.NEAREST;
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB32F, size, size, size, 0, gl.RGB, gl.FLOAT, immutableData);
  }

  bind(unit: number): void {
    this.gl.activeTexture(this.gl.TEXTURE0 + unit);
    this.gl.bindTexture(this.gl.TEXTURE_3D, this.handle);
  }

  destroy(): void {
    this.gl.deleteTexture(this.handle);
    noteDeletedHandle(this.handle);
  }
}
