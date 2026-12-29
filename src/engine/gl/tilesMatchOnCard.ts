import { Framebuffer } from './framebuffer';
import { discardStaleGlErrors } from './glErrorPolicy';
import { keepGlState } from './keptGlState';
import { Program } from './program';
import { FullscreenQuad } from './quad';
import { rawStoragePixelType, rawStorageReadFormat } from './rawTextureSnapshot';
import { assertValidRawTextureTiles, type RawTextureTileSnapshot } from './rawTextureTileSnapshot';
import { rememberedParameter } from './rememberedGlState';
import { Texture } from './texture';
import { TextureRefusedError } from './textureRefusedError';

/** Reading fewer pixels than this back costs less than comparing them on the card. */
const MIN_PIXELS = 512 * 512;
/** Pixels compared at a time: the expected ones lie in one scratch texture of at most this many (64 MB). */
const MAX_BATCH_PIXELS = 8 * 1024 * 1024;
const MAX_EDGE = 4096;
/** One answer stands for a field of this many pixels squared. */
const FIELD = 16;

const VERTEX = `#version 300 es
layout(location=0) in vec2 a_position;
void main() { gl_Position = vec4(a_position, 0.0, 1.0); }`;
/** Compares bits, not values: a zero that changed its sign is a difference, as it is for the bytes read back. */
const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D uLive;
uniform sampler2D uExpected;
uniform vec2 uLiveAt;
uniform vec2 uExpectedAt;
uniform vec2 uSize;
uniform vec2 uAnswerAt;
out vec4 outColor;
void main() {
  ivec2 from = (ivec2(gl_FragCoord.xy) - ivec2(uAnswerAt)) * ${FIELD};
  ivec2 to = min(from + ${FIELD}, ivec2(uSize));
  for (int y = from.y; y < to.y; ++y) for (int x = from.x; x < to.x; ++x) {
    ivec2 p = ivec2(x, y);
    if (any(notEqual(floatBitsToUint(texelFetch(uLive, ivec2(uLiveAt) + p, 0)), floatBitsToUint(texelFetch(uExpected, ivec2(uExpectedAt) + p, 0))))) {
      outColor = vec4(0.0, 1.0, 0.0, 1.0);
      return;
    }
  }
  outColor = vec4(1.0);
}`;

interface Pass { readonly program: Program; readonly quad: FullscreenQuad }
const passes = new WeakMap<WebGL2RenderingContext, Pass>();

function pass(gl: WebGL2RenderingContext): Pass {
  const kept = passes.get(gl);
  if (kept && gl.isProgram(kept.program.handle)) return kept;
  const made = { program: new Program(gl, VERTEX, FRAGMENT, 'tiles-match-on-card'), quad: new FullscreenQuad(gl) };
  passes.set(gl, made);
  return made;
}

interface Placed { readonly tile: RawTextureTileSnapshot; readonly x: number; readonly y: number }
interface Shelves { readonly placed: Placed[]; readonly width: number; readonly height: number }

/** Lays the tiles in rows, each as wide as `scale` leaves of it. */
function shelve(tiles: readonly RawTextureTileSnapshot[], scale: number): Shelves {
  const placed: Placed[] = [];
  let x = 0, y = 0, rowHeight = 0, width = 0;
  for (const tile of tiles) {
    const w = Math.ceil(tile.width / scale), h = Math.ceil(tile.height / scale);
    if (x > 0 && x + w > MAX_EDGE) { y += rowHeight; x = 0; rowHeight = 0; }
    placed.push({ tile, x, y });
    x += w;
    width = Math.max(width, x);
    rowHeight = Math.max(rowHeight, h);
  }
  return { placed, width, height: y + rowHeight };
}

function batches(tiles: readonly RawTextureTileSnapshot[]): RawTextureTileSnapshot[][] {
  const all: RawTextureTileSnapshot[][] = [];
  let pixels = Infinity;
  for (const tile of tiles) {
    const own = tile.width * tile.height;
    if (pixels + own > MAX_BATCH_PIXELS) { all.push([]); pixels = 0; }
    all.at(-1)!.push(tile);
    pixels += own;
  }
  return all;
}

/**
 * True when the graphics card has shown that `texture` holds exactly these tiles, bit for bit: they go up, are compared
 * there, and one answer for each field comes back, where reading all pixels back held the page for 0.1 s per 7 megapixels.
 * False only says it is not shown (a difference, few pixels, 32-bit tiles, no memory): the caller then reads them back.
 */
export function tilesMatchOnCard(
  gl: WebGL2RenderingContext,
  texture: Texture,
  tiles: readonly RawTextureTileSnapshot[],
): boolean {
  const storage = tiles[0]?.storage, role = tiles[0]?.role;
  if (!storage || !role || tiles.some(tile => tile.storage !== storage || tile.width > MAX_EDGE || tile.height > MAX_EDGE)) return false;
  if (!(storage === 'rgba16f-half' && texture.internalFormat === gl.RGBA16F) && !(storage === 'rgba8' && texture.internalFormat === gl.RGBA8)) return false;
  if (tiles.reduce((sum, tile) => sum + tile.width * tile.height, 0) < MIN_PIXELS) return false;
  assertValidRawTextureTiles(tiles, texture, gl, role);
  const answers = shelve(tiles, FIELD), groups = batches(tiles).map(group => shelve(group, 1));
  const edge = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
  const height = Math.max(...groups.map(group => group.height)), width = Math.max(...groups.map(group => group.width));
  if (answers.height > edge || height > edge) return false;
  const pack = rememberedParameter(gl, gl.PACK_ALIGNMENT) as number;
  let expected: Texture | null = null, target: Framebuffer | null = null, shown = false;
  try {
    keepGlState(gl, () => {
      const previousUnit1 = (gl.activeTexture(gl.TEXTURE1), gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null);
      const blend = gl.isEnabled(gl.BLEND);
      try {
        const { program, quad } = pass(gl);
        const format = rawStorageReadFormat(gl, storage), type = rawStoragePixelType(gl, storage);
        expected = new Texture(gl, { width, height, internalFormat: texture.internalFormat, format, type, filter: gl.NEAREST, wrap: gl.CLAMP_TO_EDGE });
        target = Framebuffer.create(gl, { width: answers.width, height: answers.height, internalFormat: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE });
        gl.disable(gl.BLEND);
        gl.disable(gl.SCISSOR_TEST);
        let next = 0;
        for (const group of groups) {
          for (const { tile, x, y } of group.placed) expected.uploadSubPixels(x, y, tile.width, tile.height, tile.data, format, type);
          target.bind();
          program.use();
          texture.bind(0);
          expected.bind(1);
          program.setUniform('uLive', { kind: 'sampler2D', value: 0 });
          program.setUniform('uExpected', { kind: 'sampler2D', value: 1 });
          for (const { tile, x, y } of group.placed) {
            const answer = answers.placed[next++]!;
            gl.viewport(answer.x, answer.y, Math.ceil(tile.width / FIELD), Math.ceil(tile.height / FIELD));
            program.setUniform('uLiveAt', [tile.x, tile.glY]);
            program.setUniform('uExpectedAt', [x, y]);
            program.setUniform('uSize', [tile.width, tile.height]);
            program.setUniform('uAnswerAt', [answer.x, answer.y]);
            quad.drawFullscreen(program);
          }
        }
        gl.pixelStorei(gl.PACK_ALIGNMENT, 4);
        const said = new Uint8Array(answers.width * answers.height * 4);
        gl.readPixels(0, 0, answers.width, answers.height, gl.RGBA, gl.UNSIGNED_BYTE, said);
        // Every field must have said yes itself: a card that lost its context, had no memory or drew nothing leaves zeros.
        shown = !gl.isContextLost() && answers.placed.every(({ tile, x, y }) => {
          const w = Math.ceil(tile.width / FIELD), h = Math.ceil(tile.height / FIELD);
          for (let row = y; row < y + h; row += 1) for (let column = x; column < x + w; column += 1) {
            if (said[(row * answers.width + column) * 4] !== 255) return false;
          }
          return true;
        });
      } finally {
        gl.pixelStorei(gl.PACK_ALIGNMENT, pack);
        if (blend) gl.enable(gl.BLEND);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, previousUnit1);
      }
    });
  } catch (error) {
    if (!(error instanceof TextureRefusedError)) throw error;
  } finally {
    (expected as Texture | null)?.destroy();
    (target as Framebuffer | null)?.destroy();
  }
  // What this left waiting is not the reading's that follows.
  if (!shown) discardStaleGlErrors(gl);
  return shown;
}
