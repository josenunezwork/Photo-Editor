// Writes an animated .webp from raw frames. ffmpeg's own animation encoder leaves out pixels that differ by up to about
// five levels from the frame before, so a slow change of color leaves patches of older frames standing in a sky. Here a
// block of the picture is either shown as it was or drawn again whole.
import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import type { Readable } from 'node:stream';

/** The size of the blocks WebP itself works in. */
const BLOCK = 16;
/** A block is drawn again when it is off by this much on average, or by `PEAK` at one pixel. */
const MEAN = 0.5;
const PEAK = 4;

export interface WebpClip {
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  /** 0 to 100. While most of the picture moves, less is spent; it is drawn once more in full quality when it comes to rest. */
  readonly quality: number;
}

interface Part { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
interface Drawn { readonly part: Part; readonly over: boolean; readonly picture: Promise<Buffer>; frames: number }

function blockDiffers(now: Buffer, shown: Buffer, part: Part, stride: number): boolean {
  let sum = 0;
  for (let y = part.y; y < part.y + part.height; y += 1) {
    const from = (y * stride + part.x) * 4;
    for (let at = from; at < from + part.width * 4; at += 1) {
      const off = Math.abs(now[at]! - shown[at]!);
      if (off > PEAK) return true;
      sum += off;
    }
  }
  return sum > MEAN * part.width * part.height * 3;
}

/**
 * Colors the clear places of a picture. The encoder smooths across a seam, and a strange color beside it shows as a thin
 * line. So the edge of a drawn block goes on into the clear blocks around it; farther away one color stands, which costs
 * next to nothing.
 */
function fillClear(pixels: Buffer, part: Part, isDrawn: (column: number, row: number) => boolean): void {
  const copy = (toX: number, toY: number, fromX: number, fromY: number): void => { pixels.copyWithin((toY * part.width + toX) * 4, (fromY * part.width + fromX) * 4, (fromY * part.width + fromX + 1) * 4); };
  for (let row = 0; row * BLOCK < part.height; row += 1) for (let column = 0; column * BLOCK < part.width; column += 1) {
    if (isDrawn(column, row)) continue;
    const left = column * BLOCK;
    const top = row * BLOCK;
    const right = Math.min(left + BLOCK, part.width) - 1;
    const bottom = Math.min(top + BLOCK, part.height) - 1;
    const far = part.width + part.height;
    const corner = [[-1, -1], [1, -1], [-1, 1], [1, 1]].find(([x, y]) => isDrawn(column + x!, row + y!));
    for (let y = top; y <= bottom; y += 1) for (let x = left; x <= right; x += 1) {
      const sides = [
        { off: isDrawn(column - 1, row) ? x - left : far, x: left - 1, y },
        { off: isDrawn(column + 1, row) ? right - x : far, x: right + 1, y },
        { off: isDrawn(column, row - 1) ? y - top : far, x, y: top - 1 },
        { off: isDrawn(column, row + 1) ? bottom - y : far, x, y: bottom + 1 },
      ];
      const nearest = sides.reduce((best, side) => (side.off < best.off ? side : best));
      if (nearest.off < far) copy(x, y, nearest.x, nearest.y);
      else if (corner) copy(x, y, corner[0]! < 0 ? left - 1 : right + 1, corner[1]! < 0 ? top - 1 : bottom + 1);
      else if (left > 0) copy(x, y, left - 1, top);
      else if (top > 0) copy(x, y, left, top - 1);
      else pixels.fill(128, (y * part.width + x) * 4, (y * part.width + x + 1) * 4);
    }
  }
}

/** One still .webp out of raw RGBA pixels. */
function encodeStill(pixels: Buffer, { width, height }: Part, quality: number): Promise<Buffer> {
  return new Promise((done, fail) => {
    const run = spawn(process.env.FFMPEG ?? 'ffmpeg', ['-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width.toString()}x${height.toString()}`, '-i', '-',
      '-c:v', 'libwebp', '-pix_fmt', 'bgra', '-q:v', quality.toString(), '-compression_level', '5', '-f', 'webp', '-'], { stdio: ['pipe', 'pipe', 'inherit'] });
    const parts: Buffer[] = [];
    run.stdout.on('data', (chunk: Buffer) => parts.push(chunk));
    run.on('error', fail);
    run.on('close', (code) => { if (code === 0) done(Buffer.concat(parts)); else fail(new Error(`ffmpeg failed (${String(code)}) on a picture of the clip.`)); });
    run.stdin.on('error', () => undefined);
    run.stdin.end(pixels);
  });
}

function chunk(name: string, body: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.write(name, 0, 'latin1');
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat(body.length % 2 === 0 ? [head, body] : [head, body, Buffer.alloc(1)]);
}

/** One part of a still file: `VP8 ` is its color, `ALPH` what is see-through; nothing when the file has no such part. */
function pictureChunk(still: Buffer, name: 'VP8 ' | 'ALPH'): Buffer {
  for (let at = 12; at + 8 <= still.length;) {
    const size = still.readUInt32LE(at + 4);
    if (still.toString('latin1', at, at + 4) === name) return chunk(name, still.subarray(at + 8, at + 8 + size));
    at += 8 + size + (size % 2);
  }
  return Buffer.alloc(0);
}

/** Puts still pictures together as one endless clip (https://developers.google.com/speed/webp/docs/riff_container). */
function animation({ width, height, fps }: WebpClip, frames: readonly { readonly part: Part; readonly over: boolean; readonly picture: Buffer; readonly frames: number }[]): Buffer {
  const head = Buffer.alloc(10);
  head[0] = 0x12; // it moves, and it has see-through places
  head.writeUIntLE(width - 1, 4, 3);
  head.writeUIntLE(height - 1, 7, 3);
  let played = 0;
  const pictures = frames.map(({ part, over, picture, frames: count }) => {
    const frame = Buffer.alloc(16);
    frame.writeUIntLE(part.x / 2, 0, 3);
    frame.writeUIntLE(part.y / 2, 3, 3);
    frame.writeUIntLE(part.width - 1, 6, 3);
    frame.writeUIntLE(part.height - 1, 9, 3);
    const start = Math.round((played * 1000) / fps);
    played += count;
    frame.writeUIntLE(Math.round((played * 1000) / fps) - start, 12, 3);
    frame[15] = over ? 0 : 2; // laid over what stands there, or in place of it
    return chunk('ANMF', Buffer.concat([frame, picture]));
  });
  const body = Buffer.concat([Buffer.from('WEBP', 'latin1'), chunk('VP8X', head), chunk('ANIM', Buffer.alloc(6)), ...pictures]);
  const riff = Buffer.alloc(8);
  riff.write('RIFF', 0, 'latin1');
  riff.writeUInt32LE(body.length, 4);
  return Buffer.concat([riff, body]);
}

/** Reads raw RGBA frames and writes the clip. */
export async function writeWebp(raw: Readable, target: string, clip: WebpClip): Promise<void> {
  const { width, height, quality } = clip;
  const columns = Math.ceil(width / BLOCK);
  const rows = Math.ceil(height / BLOCK);
  const block = (index: number): Part => {
    const x = (index % columns) * BLOCK;
    const y = Math.floor(index / columns) * BLOCK;
    return { x, y, width: Math.min(BLOCK, width - x), height: Math.min(BLOCK, height - y) };
  };
  const shown = Buffer.alloc(width * height * 4);
  const rough = new Uint8Array(columns * rows);
  const drawn: Drawn[] = [];
  const running = new Set<Promise<unknown>>();

  const draw = (now: Buffer, blocks: readonly number[], sharpness: number): Drawn => {
    const left = Math.min(...blocks.map((index) => index % columns)) * BLOCK;
    const top = Math.floor(blocks[0]! / columns) * BLOCK;
    const right = Math.min(width, (Math.max(...blocks.map((index) => index % columns)) + 1) * BLOCK);
    const bottom = Math.min(height, (Math.floor(blocks.at(-1)! / columns) + 1) * BLOCK);
    const part = { x: left, y: top, width: right - left, height: bottom - top };
    for (const index of blocks) {
      const { x, y, width: w, height: h } = block(index);
      for (let row = y; row < y + h; row += 1) now.copy(shown, (row * width + x) * 4, (row * width + x) * 4, (row * width + x + w) * 4);
    }
    const pixels = Buffer.concat(Array.from({ length: part.height }, (_, row) => shown.subarray(((top + row) * width + left) * 4, ((top + row) * width + right) * 4)));
    const drawnBlocks = new Set(blocks);
    const isDrawn = (column: number, row: number): boolean => column >= 0 && column < Math.ceil(part.width / BLOCK)
      && drawnBlocks.has((top / BLOCK + row) * columns + left / BLOCK + column);
    const over = blocks.length < Math.ceil(part.width / BLOCK) * Math.ceil(part.height / BLOCK);
    // Color and see-through places are encoded one by one, because the encoder paints over the color of a clear place.
    const mask = Buffer.alloc(over ? pixels.length : 0);
    if (over) {
      for (let y = 0; y < part.height; y += 1) for (let x = 0; x < part.width; x += 1) {
        const alpha = (y * part.width + x) * 4 + 3;
        if (isDrawn(Math.floor(x / BLOCK), Math.floor(y / BLOCK))) mask[alpha] = pixels[alpha]!;
      }
      fillClear(pixels, part, isDrawn);
    }
    const color = encodeStill(pixels, part, sharpness);
    const picture = Promise.all([over ? encodeStill(mask, part, 0) : color, color])
      .then(([clear, still]) => Buffer.concat([pictureChunk(clear, 'ALPH'), pictureChunk(still, 'VP8 ')]));
    const settled: Promise<unknown> = picture.catch(() => undefined).then(() => running.delete(settled));
    running.add(settled);
    return { part, over, picture, frames: 1 };
  };

  const take = async (now: Buffer): Promise<void> => {
    const changed: number[] = [];
    for (let index = 0; index < columns * rows; index += 1) if (drawn.length === 0 || blockDiffers(now, shown, block(index), width)) changed.push(index);
    const moving = drawn.length > 0 && changed.length > columns * rows * 0.2;
    // At rest again: what was drawn in a hurry is drawn once more.
    if (!moving) for (let index = 0; index < rough.length; index += 1) if (rough[index] === 1 && !changed.includes(index)) changed.push(index);
    if (changed.length === 0) { drawn.at(-1)!.frames += 1; return; }
    changed.sort((a, b) => a - b);
    for (const index of changed) rough[index] = moving ? 1 : 0;
    drawn.push(draw(now, changed, moving ? quality * 0.45 : quality));
    if (running.size >= 8) await Promise.race(running);
  };

  let waiting: Buffer[] = [];
  let size = 0;
  for await (const piece of raw) {
    waiting.push(piece as Buffer);
    size += (piece as Buffer).length;
    while (size >= shown.length) {
      const all = Buffer.concat(waiting);
      await take(all.subarray(0, shown.length));
      waiting = [all.subarray(shown.length)];
      size = all.length - shown.length;
    }
  }
  if (drawn.length === 0) throw new Error('The clip has no frames.');
  await writeFile(target, animation(clip, await Promise.all(drawn.map(async ({ part, over, picture, frames }) => ({ part, over, frames, picture: await picture })))));
}
