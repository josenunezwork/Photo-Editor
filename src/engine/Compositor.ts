import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { CanvasSize, Viewport } from '@/state/editorStore';

import { ResourceManager } from './ResourceManager';
import { createGL, type GLCaps, type GLTextureFormats } from './gl/context';
import { FboPool } from './gl/fboPool';
import { Framebuffer } from './gl/framebuffer';
import { Program } from './gl/program';
import { FullscreenQuad } from './gl/quad';
import { getTexImageSourceSize, Texture } from './gl/texture';
import { colorManagementGLSL, fullscreenVertexShader, utilityGLSL } from './shaders/common';

const convertFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;

in vec2 vUv;
uniform sampler2D uSource;
out vec4 outColor;

${colorManagementGLSL}

void main() {
  vec4 srgb = texture(uSource, vec2(vUv.x, 1.0 - vUv.y));
  outColor = vec4(srgb_to_linear(clamp(srgb.rgb, 0.0, 1.0)), srgb.a);
}
`;

const copyFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;

in vec2 vUv;
uniform sampler2D uSource;
out vec4 outColor;

void main() {
  outColor = texture(uSource, vUv);
}
`;

const normalCompositeFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;

in vec2 vUv;
uniform sampler2D uBase;
uniform sampler2D uLayer;
uniform sampler2D uMask;
uniform vec2 uDocumentSize;
uniform vec2 uLayerOffset;
uniform vec2 uLayerSize;
uniform float uOpacity;
uniform int uHasMask;
out vec4 outColor;

void main() {
  vec4 base = texture(uBase, vUv);
  vec2 docPx = vec2(vUv.x * uDocumentSize.x, (1.0 - vUv.y) * uDocumentSize.y);
  vec2 layerPx = docPx - uLayerOffset;

  if (layerPx.x < 0.0 || layerPx.y < 0.0 || layerPx.x >= uLayerSize.x || layerPx.y >= uLayerSize.y) {
    outColor = base;
    return;
  }

  vec2 layerUv = vec2(layerPx.x / uLayerSize.x, 1.0 - layerPx.y / uLayerSize.y);
  vec4 layer = texture(uLayer, layerUv);
  float mask = (uHasMask == 1) ? texture(uMask, layerUv).r : 1.0;
  float srcA = clamp(layer.a * uOpacity * mask, 0.0, 1.0);
  float baseA = clamp(base.a, 0.0, 1.0);
  float outA = srcA + baseA * (1.0 - srcA);

  if (outA <= 0.0) {
    outColor = vec4(0.0);
    return;
  }

  vec3 outRgb = (layer.rgb * srcA + base.rgb * baseA * (1.0 - srcA)) / outA;
  outColor = vec4(outRgb, outA);
}
`;

const presentFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;

in vec2 vUv;
uniform sampler2D uAccumulator;
uniform vec2 uCanvasSize;
uniform vec2 uDocumentSize;
uniform vec2 uPan;
uniform float uZoom;
uniform float uDevicePixelRatio;
out vec4 outColor;

${colorManagementGLSL}
${utilityGLSL}

void main() {
  vec2 screenPx = vec2(gl_FragCoord.x, uCanvasSize.y * uDevicePixelRatio - gl_FragCoord.y) / uDevicePixelRatio;
  vec3 bg = checker(screenPx * uDevicePixelRatio, 8.0 * uDevicePixelRatio);
  vec2 imagePx = (screenPx - uPan) / uZoom;

  if (imagePx.x < 0.0 || imagePx.y < 0.0 || imagePx.x >= uDocumentSize.x || imagePx.y >= uDocumentSize.y) {
    outColor = vec4(bg, 1.0);
    return;
  }

  vec2 imageUv = vec2(imagePx.x / uDocumentSize.x, 1.0 - imagePx.y / uDocumentSize.y);
  vec4 linearColor = texture(uAccumulator, imageUv);
  vec3 srgb = linear_to_srgb(clamp(linearColor.rgb, 0.0, 1.0));
  outColor = vec4(mix(bg, srgb, clamp(linearColor.a, 0.0, 1.0)), 1.0);
}
`;

export class Compositor {
  readonly gl: WebGL2RenderingContext;
  readonly caps: GLCaps;
  readonly formats: GLTextureFormats;
  readonly pool: FboPool;
  readonly resources: ResourceManager;
  private readonly quad: FullscreenQuad;
  private readonly convertProgram: Program;
  private readonly copyProgram: Program;
  private readonly compositeProgram: Program;
  private readonly presentProgram: Program;
  private accumulatorA: Framebuffer | null = null;
  private accumulatorB: Framebuffer | null = null;
  private cachedComposite: Framebuffer | null = null;
  private cachedRevision = -1;
  private cachedWidth = 0;
  private cachedHeight = 0;

  constructor(canvas: HTMLCanvasElement) {
    const context = createGL(canvas);
    this.gl = context.gl;
    this.caps = context.caps;
    this.formats = context.formats;
    this.pool = new FboPool(this.gl, this.formats);
    this.resources = new ResourceManager(this.gl, this.formats);
    this.quad = new FullscreenQuad(this.gl);
    this.convertProgram = new Program(this.gl, fullscreenVertexShader, convertFragmentShader);
    this.copyProgram = new Program(this.gl, fullscreenVertexShader, copyFragmentShader);
    this.compositeProgram = new Program(this.gl, fullscreenVertexShader, normalCompositeFragmentShader);
    this.presentProgram = new Program(this.gl, fullscreenVertexShader, presentFragmentShader);
  }

  uploadImageToLayer(layerId: string, source: TexImageSource): void {
    const destination = this.resources.getTexture(layerId);

    if (!destination) {
      throw new Error(`Missing destination texture for layer "${layerId}".`);
    }

    const sourceSize = getTexImageSourceSize(source);
    const temp = new Texture(this.gl, {
      width: sourceSize.width,
      height: sourceSize.height,
      internalFormat: this.gl.RGBA8,
      format: this.gl.RGBA,
      type: this.gl.UNSIGNED_BYTE,
      filter: this.gl.NEAREST,
      wrap: this.gl.CLAMP_TO_EDGE,
    });
    temp.uploadImage(source);

    const target = new Framebuffer(this.gl, destination, false);
    target.bind();
    this.gl.clearColor(0, 0, 0, 0);
    this.gl.clear(this.gl.COLOR_BUFFER_BIT);
    this.convertProgram.use();
    temp.bind(0);
    this.convertProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    this.quad.drawFullscreen(this.convertProgram);
    target.destroy();
    temp.destroy();
    this.invalidate();
  }

  clearLayer(layerId: string, color: readonly [number, number, number, number]): void {
    const texture = this.resources.getTexture(layerId);

    if (!texture) {
      throw new Error(`Missing texture for layer "${layerId}".`);
    }

    const target = new Framebuffer(this.gl, texture, false);
    target.bind();
    this.gl.clearColor(color[0], color[1], color[2], color[3]);
    this.gl.clear(this.gl.COLOR_BUFFER_BIT);
    target.destroy();
    this.invalidate();
  }

  render(document: Document, viewport: Viewport, canvasSize: CanvasSize): void {
    const accumulator = this.composite(document);
    this.present(accumulator, viewport, canvasSize, document);
  }

  composite(document: Document): Framebuffer {
    this.ensureCompositeTargets(document.width, document.height);

    if (
      this.cachedComposite &&
      this.cachedRevision === document.revision &&
      this.cachedWidth === document.width &&
      this.cachedHeight === document.height
    ) {
      return this.cachedComposite;
    }

    if (!this.accumulatorA || !this.accumulatorB) {
      throw new Error('Composite targets were not initialized.');
    }

    let read = this.accumulatorA;
    let write = this.accumulatorB;
    read.bind();
    this.gl.clearColor(0, 0, 0, 0);
    this.gl.clear(this.gl.COLOR_BUFFER_BIT);

    for (const layer of document.layers) {
      if (!layer.visible || layer.opacity <= 0 || layer.type !== 'raster') {
        continue;
      }

      if (this.drawLayer(read, write, layer, document)) {
        const nextRead = write;
        write = read;
        read = nextRead;
      }
    }

    this.cachedComposite = read;
    this.cachedRevision = document.revision;
    this.cachedWidth = document.width;
    this.cachedHeight = document.height;

    return read;
  }

  present(accumulator: Framebuffer, viewport: Viewport, canvasSize: CanvasSize, document: Document): void {
    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);
    this.gl.viewport(0, 0, Math.max(1, Math.round(canvasSize.width * canvasSize.dpr)), Math.max(1, Math.round(canvasSize.height * canvasSize.dpr)));
    this.gl.clearColor(0.094, 0.094, 0.094, 1);
    this.gl.clear(this.gl.COLOR_BUFFER_BIT);

    accumulator.texture.setFilter(viewport.zoom >= 1 ? this.gl.NEAREST : this.gl.LINEAR);
    this.presentProgram.use();
    accumulator.texture.bind(0);
    this.presentProgram.setUniform('uAccumulator', { kind: 'sampler2D', value: 0 });
    this.presentProgram.setUniform('uCanvasSize', [canvasSize.width, canvasSize.height]);
    this.presentProgram.setUniform('uDocumentSize', [document.width, document.height]);
    this.presentProgram.setUniform('uPan', [viewport.panX, viewport.panY]);
    this.presentProgram.setUniform('uZoom', viewport.zoom);
    this.presentProgram.setUniform('uDevicePixelRatio', canvasSize.dpr);
    this.quad.drawFullscreen(this.presentProgram);
  }

  clear(canvasSize: CanvasSize): void {
    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);
    this.gl.viewport(0, 0, Math.max(1, Math.round(canvasSize.width * canvasSize.dpr)), Math.max(1, Math.round(canvasSize.height * canvasSize.dpr)));
    this.gl.clearColor(0.094, 0.094, 0.094, 1);
    this.gl.clear(this.gl.COLOR_BUFFER_BIT);
  }

  invalidate(): void {
    this.cachedRevision = -1;
  }

  dispose(): void {
    this.resources.disposeAll();
    this.pool.dispose();
    this.accumulatorA?.destroy();
    this.accumulatorB?.destroy();
    this.convertProgram.destroy();
    this.copyProgram.destroy();
    this.compositeProgram.destroy();
    this.presentProgram.destroy();
    this.quad.destroy();
  }

  private drawLayer(base: Framebuffer, target: Framebuffer, layer: Layer, document: Document): boolean {
    const layerTexture = this.resources.getTexture(layer.id);

    if (!layerTexture) {
      return false;
    }

    const mask = layer.hasMask && layer.maskEnabled ? this.resources.getMask(layer.id) : null;
    target.bind();
    this.compositeProgram.use();
    base.texture.bind(0);
    layerTexture.bind(1);
    this.compositeProgram.setUniform('uBase', { kind: 'sampler2D', value: 0 });
    this.compositeProgram.setUniform('uLayer', { kind: 'sampler2D', value: 1 });
    this.compositeProgram.setUniform('uDocumentSize', [document.width, document.height]);
    this.compositeProgram.setUniform('uLayerOffset', [layer.offset.x, layer.offset.y]);
    this.compositeProgram.setUniform('uLayerSize', [layer.size.w, layer.size.h]);
    this.compositeProgram.setUniform('uOpacity', layer.opacity);

    if (mask) {
      mask.bind(2);
      this.compositeProgram.setUniform('uMask', { kind: 'sampler2D', value: 2 });
      this.compositeProgram.setUniform('uHasMask', { kind: 'int', value: 1 });
    } else {
      this.compositeProgram.setUniform('uHasMask', { kind: 'int', value: 0 });
    }

    this.quad.drawFullscreen(this.compositeProgram);
    return true;
  }

  private ensureCompositeTargets(width: number, height: number): void {
    if (this.accumulatorA && this.accumulatorB && this.cachedWidth === width && this.cachedHeight === height) {
      return;
    }

    this.accumulatorA?.destroy();
    this.accumulatorB?.destroy();
    this.accumulatorA = Framebuffer.create(this.gl, {
      width,
      height,
      internalFormat: this.formats.internalFormat,
      format: this.formats.format,
      type: this.formats.type,
      filter: this.gl.NEAREST,
      wrap: this.gl.CLAMP_TO_EDGE,
    });
    this.accumulatorB = Framebuffer.create(this.gl, {
      width,
      height,
      internalFormat: this.formats.internalFormat,
      format: this.formats.format,
      type: this.formats.type,
      filter: this.gl.NEAREST,
      wrap: this.gl.CLAMP_TO_EDGE,
    });
    this.cachedComposite = null;
    this.cachedRevision = -1;
    this.cachedWidth = width;
    this.cachedHeight = height;
  }
}
