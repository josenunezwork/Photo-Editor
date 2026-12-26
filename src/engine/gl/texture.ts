import { noteDeletedHandle } from './keptGlState';
import { TextureRefusedError } from './textureRefusedError';

export interface TextureOptions {
  width: number;
  height: number;
  internalFormat: number;
  format?: number;
  type?: number;
  filter?: number;
  wrap?: number;
}

export function assertValidTextureDimensions(width: number, height: number, label = 'texture'): void {
  if (!Number.isFinite(width) || !Number.isFinite(height) || !Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error(`Invalid ${label} dimensions: ${width} × ${height}`);
  }
}

export function getTexImageSourceSize(source: TexImageSource): { width: number; height: number } {
  if ('videoWidth' in source && 'videoHeight' in source) {
    return { width: source.videoWidth, height: source.videoHeight };
  }

  if ('displayWidth' in source && 'displayHeight' in source) {
    return { width: source.displayWidth, height: source.displayHeight };
  }

  if ('naturalWidth' in source && 'naturalHeight' in source) {
    return { width: source.naturalWidth, height: source.naturalHeight };
  }

  if ('width' in source && 'height' in source && typeof source.width === 'number' && typeof source.height === 'number') {
    return { width: source.width, height: source.height };
  }

  throw new Error('Unable to determine image source dimensions.');
}

export class Texture {
  #gl: WebGL2RenderingContext;
  #storageMutationGenerationValue = 0;
  #allocationGenerationValue = 0;
  #width: number;
  #height: number;
  #handle: WebGLTexture;
  #internalFormat: number;
  #format: number;
  #type: number;
  #filter: number;
  #wrap: number;

  get handle(): WebGLTexture {
    return this.#handle;
  }

  get internalFormat(): number {
    return this.#internalFormat;
  }

  get format(): number {
    return this.#format;
  }

  get type(): number {
    return this.#type;
  }

  get width(): number {
    return this.#width;
  }

  get height(): number {
    return this.#height;
  }

  /**
   * Monotonic witness for writes to this exact texture allocation. Resource
   * owners use it in addition to their semantic revisions so a caller holding
   * a live Texture cannot mutate storage through upload* without invalidating
   * an already-issued residency proof.
   */
  get storageMutationGeneration(): number {
    return this.#storageMutationGenerationValue;
  }

  /**
   * Counts the storages this texture has been given. Every `texImage2D` here must raise it: `Framebuffer` asks the card
   * about a storage once, and one put in its place uncounted would pass for the one that was asked about.
   */
  get allocationGeneration(): number {
    return this.#allocationGenerationValue;
  }

  constructor(gl: WebGL2RenderingContext, options: TextureOptions) {
    assertValidTextureDimensions(options.width, options.height);

    const handle = gl.createTexture();

    if (!handle) {
      throw new TextureRefusedError('Unable to create WebGL texture.');
    }

    this.#gl = gl;
    this.#handle = handle;
    this.#width = options.width;
    this.#height = options.height;
    this.#internalFormat = options.internalFormat;
    this.#format = options.format ?? gl.RGBA;
    this.#type = options.type ?? gl.UNSIGNED_BYTE;
    this.#filter = options.filter ?? gl.NEAREST;
    this.#wrap = options.wrap ?? gl.CLAMP_TO_EDGE;

    this.bind(0);
    this.applyParameters();
    gl.texImage2D(gl.TEXTURE_2D, 0, this.internalFormat, this.width, this.height, 0, this.format, this.type, null);
    // Prevent callers from shadowing the runtime-private witness/dimension
    // getters with forged own properties after the texture escapes.
    Object.preventExtensions(this);
  }

  uploadImage(source: TexImageSource): void {
    const size = getTexImageSourceSize(source);
    assertValidTextureDimensions(size.width, size.height, 'image texture');
    this.advanceStorageMutationGeneration();
    this.#allocationGenerationValue += 1;
    this.bind(0);
    this.#gl.pixelStorei(this.#gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    this.#gl.pixelStorei(this.#gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, this.#gl.NONE);
    this.#gl.texImage2D(this.#gl.TEXTURE_2D, 0, this.internalFormat, this.format, this.type, source);
    this.#width = size.width;
    this.#height = size.height;
  }

  uploadPixels(data: ArrayBufferView | null, format = this.format, type = this.type): void {
    this.advanceStorageMutationGeneration();
    this.#allocationGenerationValue += 1;
    this.bind(0);
    this.#gl.texImage2D(this.#gl.TEXTURE_2D, 0, this.internalFormat, this.width, this.height, 0, format, type, data);
  }

  /**
   * Upload a tightly packed sub-rectangle into the existing texture allocation without
   * reallocating. Rows are laid out top-to-bottom matching {@link uploadPixels}; no
   * UNPACK_FLIP is applied so texel `(x + xOffset, y + yOffset)` receives `data` row `y`.
   */
  uploadSubPixels(
    xOffset: number,
    yOffset: number,
    width: number,
    height: number,
    data: ArrayBufferView,
    format = this.format,
    type = this.type,
  ): void {
    this.advanceStorageMutationGeneration();
    this.bind(0);
    this.#gl.texSubImage2D(this.#gl.TEXTURE_2D, 0, xOffset, yOffset, width, height, format, type, data);
  }

  resize(width: number, height: number): void {
    assertValidTextureDimensions(width, height);

    if (this.width === width && this.height === height) {
      return;
    }

    this.advanceStorageMutationGeneration();
    this.#allocationGenerationValue += 1;
    this.#width = width;
    this.#height = height;
    this.bind(0);
    this.#gl.texImage2D(this.#gl.TEXTURE_2D, 0, this.internalFormat, width, height, 0, this.format, this.type, null);
  }

  setFilter(filter: number): void {
    if (this.#filter === filter) {
      return;
    }

    this.#filter = filter;
    this.bind(0);
    this.#gl.texParameteri(this.#gl.TEXTURE_2D, this.#gl.TEXTURE_MIN_FILTER, filter);
    this.#gl.texParameteri(this.#gl.TEXTURE_2D, this.#gl.TEXTURE_MAG_FILTER, filter);
  }

  bind(unit: number): void {
    this.#gl.activeTexture(this.#gl.TEXTURE0 + unit);
    this.#gl.bindTexture(this.#gl.TEXTURE_2D, this.handle);
  }

  destroy(): void {
    this.advanceStorageMutationGeneration();
    this.#allocationGenerationValue += 1;
    this.#gl.deleteTexture(this.handle);
    noteDeletedHandle(this.handle);
  }

  private advanceStorageMutationGeneration(): void {
    if (this.#storageMutationGenerationValue >= Number.MAX_SAFE_INTEGER) {
      throw new Error('Texture storage mutation generation exhausted.');
    }
    this.#storageMutationGenerationValue += 1;
  }

  private applyParameters(): void {
    this.#gl.texParameteri(this.#gl.TEXTURE_2D, this.#gl.TEXTURE_MIN_FILTER, this.#filter);
    this.#gl.texParameteri(this.#gl.TEXTURE_2D, this.#gl.TEXTURE_MAG_FILTER, this.#filter);
    this.#gl.texParameteri(this.#gl.TEXTURE_2D, this.#gl.TEXTURE_WRAP_S, this.#wrap);
    this.#gl.texParameteri(this.#gl.TEXTURE_2D, this.#gl.TEXTURE_WRAP_T, this.#wrap);
  }
}
