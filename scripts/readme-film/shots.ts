import { srgbToLinear } from '@/lib/color/color';
import { rodrigues } from '@/lib/panorama/panoramaGeometry';
import { seedFileFrom, type SeedFile } from '../drive/lib';
import { encodeJpegFast, LIN_LUT, mat3Mul, sampleLinearBicubic, spliceExifFocal35mm } from '../score/panoramaShoot';

export interface PhotoPixels { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }

/** One shot of a demo photo, as a camera turned by these degrees would take it. */
export interface Shot {
  readonly name: string;
  readonly yaw: number;
  readonly pitch: number;
  readonly roll: number;
  readonly stops: number;
}

export interface Shooting {
  readonly width: number;
  readonly height: number;
  /** 35 mm equivalent, on the long side. */
  readonly focal: number;
  /** Degrees from the middle of the demo photo to its left edge. */
  readonly reach: number;
  /** How many stops the brightest parts of the scene lie above what the demo photo shows; the shots clip them, as a sensor does. */
  readonly glare: number;
  readonly noise: number;
}

const RADIANS = Math.PI / 180;
const LINEAR = Float32Array.from({ length: 256 }, (_, value) => srgbToLinear(value / 255));

function blur(plane: Float32Array, width: number, height: number, radius: number): Float32Array {
  let from = plane;
  for (const [count, length, step, stride] of [[height, width, 1, width], [width, height, width, 1]] as const) {
    const to = new Float32Array(plane.length);
    for (let line = 0; line < count; line += 1) {
      const at = (index: number): number => from[line * stride + Math.min(length - 1, Math.max(0, index)) * step]!;
      let sum = 0;
      for (let index = -radius; index <= radius; index += 1) sum += at(index);
      for (let index = 0; index < length; index += 1) {
        to[line * stride + index * step] = sum / (2 * radius + 1);
        sum += at(index + radius + 1) - at(index - radius);
      }
    }
    from = to;
  }
  return from;
}

function sceneLight(photo: PhotoPixels, glare: number): Float32Array {
  const { width, height, data } = photo;
  const light = new Float32Array(width * height * 3);
  const bright = new Float32Array(width * height);
  for (let index = 0; index < bright.length; index += 1) {
    for (let channel = 0; channel < 3; channel += 1) light[index * 3 + channel] = LINEAR[data[index * 4 + channel]!]!;
    bright[index] = Math.max(light[index * 3]!, light[index * 3 + 1]!, light[index * 3 + 2]!);
  }
  if (glare === 0) return light;
  const soft = blur(blur(bright, width, height, 6), width, height, 6);
  for (let index = 0; index < bright.length; index += 1) {
    const part = Math.min(1, Math.max(0, (soft[index]! - 0.12) / 0.5));
    const gain = 2 ** (glare * part * part * (3 - 2 * part));
    for (let channel = 0; channel < 3; channel += 1) light[index * 3 + channel]! *= gain;
  }
  return light;
}

/** Made from one demo photo by arithmetic alone, the same each time. */
export function takeShots(photo: PhotoPixels, shooting: Shooting, shots: readonly Shot[]): SeedFile[] {
  const light = sceneLight(photo, shooting.glare);
  const { width, height, focal, noise } = shooting;
  const far = (focal / 36) * Math.max(width, height);
  const world = photo.width / 2 / Math.tan(shooting.reach * RADIANS);
  let seed = 7;
  const grain = (): number => {
    let sum = -3;
    for (let index = 0; index < 6; index += 1) {
      seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
      sum += (seed >>> 8) / 0x1000000;
    }
    return sum * 1.41;
  };
  return shots.map((shot) => {
    const turn = mat3Mul(rodrigues(0, shot.yaw * RADIANS, 0), mat3Mul(rodrigues(shot.pitch * RADIANS, 0, 0), rodrigues(0, 0, shot.roll * RADIANS)));
    const rgba = new Uint8Array(width * height * 4);
    const rgb = new Float32Array(3);
    const gain = 2 ** shot.stops;
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const dx = (x + 0.5 - width / 2) / far;
      const dy = (y + 0.5 - height / 2) / far;
      const depth = turn[6] * dx + turn[7] * dy + turn[8];
      const u = photo.width / 2 + (world * (turn[0] * dx + turn[1] * dy + turn[2])) / depth - 0.5;
      const v = photo.height / 2 + (world * (turn[3] * dx + turn[4] * dy + turn[5])) / depth - 0.5;
      if (u < 0 || v < 0 || u > photo.width - 1 || v > photo.height - 1) throw new Error(`${shot.name} looks past the edge of the demo photo.`);
      sampleLinearBicubic(light, photo.width, photo.height, u, v, rgb);
      const at = (y * width + x) * 4;
      for (let channel = 0; channel < 3; channel += 1) {
        const value = rgb[channel]! * gain;
        const seen = value + grain() * noise * Math.sqrt(Math.min(1, value) + 0.002);
        rgba[at + channel] = LIN_LUT[Math.round(Math.min(1, Math.max(0, seen)) * 4096)]!;
      }
      rgba[at + 3] = 255;
    }
    return seedFileFrom(`${shot.name}.jpg`, spliceExifFocal35mm(encodeJpegFast(rgba, width, height, 95), focal));
  });
}
