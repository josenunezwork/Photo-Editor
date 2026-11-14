/** Deterministic portrait and its unoccluded background for subject-edge measurements. */
export interface SubjectPortraitFixture {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  background: Uint8ClampedArray;
  alpha: Uint8Array;
}

const clamp = (value: number) => Math.max(0, Math.min(1, value));
const smooth = (value: number) => { const t = clamp(value); return t * t * (3 - 2 * t); };
const hash = (x: number, y: number) => {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
};
const noise = (x: number, y: number, scale: number) => {
  const xx = x / scale, yy = y / scale, ix = Math.floor(xx), iy = Math.floor(yy);
  const fx = smooth(xx - ix), fy = smooth(yy - iy);
  const a = hash(ix, iy) * (1 - fx) + hash(ix + 1, iy) * fx;
  const b = hash(ix, iy + 1) * (1 - fx) + hash(ix + 1, iy + 1) * fx;
  return a * (1 - fy) + b * fy;
};

const linear = Float64Array.from({ length: 256 }, (_, value) => {
  const channel = value / 255;
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
});
const encoded = (value: number) => 255 * (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055);

export function createSubjectPortrait(width: number, height: number): SubjectPortraitFixture {
  const rgba = new Uint8ClampedArray(width * height * 4);
  const background = new Uint8ClampedArray(rgba.length);
  const alpha = new Uint8Array(width * height);
  const pixel = 1 / Math.min(width, height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const u = (x + 0.5) / width, v = (y + 0.5) / height;
    const foliage = noise(x, y, width / 13) * 0.5 + noise(x, y, width / 55) * 0.32 + noise(x, y, width / 210) * 0.18;
    const fleck = hash(x, y) - 0.5;
    const bright = (u > 0.338 && u < 0.366 && v > 0.24 && v < 0.47)
      || (u > 0.64 && u < 0.67 && v > 0.34 && v < 0.59);
    const colorPatch = noise(x + width * 2, y - height, width / 8);
    const bg = bright ? [240, 211, 62] : [25 + 97 * foliage + 75 * colorPatch + 18 * fleck, 42 + 131 * foliage - 23 * colorPatch + 12 * fleck, 30 + 78 * (1 - foliage) + 45 * colorPatch + 20 * fleck];
    const angle = Math.atan2((v - 0.326) / 0.235, (u - 0.5) / 0.15);
    const fringe = 0.0018 * Math.sin(angle * 41 + Math.sin(angle * 9)) + 0.0012 * Math.sin(angle * 127 + Math.sin(angle * 17)) + 0.0008 * Math.sin(angle * 251);
    const hairDistance = 1 - Math.hypot((u - 0.5) / (0.15 + fringe), (v - 0.326) / (0.235 + fringe));
    const shoulderDistance = 1 - Math.hypot((u - 0.5) / 0.265, (v - 0.92) / 0.41);
    const silhouette = Math.max(hairDistance * 0.15, shoulderDistance * 0.265);
    const coverage = smooth(silhouette / (3 * pixel) + 0.5);
    const faceDistance = 1 - Math.hypot((u - 0.5 + 0.008 * (v - 0.35)) / 0.105, (v - 0.355) / 0.157);
    const face = smooth(faceDistance * 45) * smooth((v - 0.238) * 100);
    const neckWidth = 0.045 + 0.15 * Math.max(0, v - 0.49);
    const neck = smooth((neckWidth - Math.abs(u - 0.5)) * 90) * smooth((v - 0.46) * 50) * smooth((0.64 - v + 1.5 * (u - 0.5) ** 2) * 40);
    const skin = Math.max(face, neck);
    const light = clamp(1 - Math.hypot((u - 0.46) / 0.27, (v - 0.30) / 0.38));
    const texture = (hash(x, y) - 0.5) * 8;
    const hairTexture = 5 * Math.sin(u * 790 + v * 38) + 8 * noise(x, y, width / 90);
    const clothFold = 16 * Math.sin(u * 38 + 7 * Math.sin(v * 5)) * smooth((v - 0.55) * 8);
    const hairCloth = v < 0.56 ? [34 + 27 * light + hairTexture, 23 + 19 * light + hairTexture * 0.6, 20 + 13 * light + hairTexture * 0.4]
      : [35 + 24 * light + texture + clothFold, 53 + 29 * light + texture + clothFold, 82 + 35 * light + texture + clothFold];
    const eyeDistance = Math.hypot((Math.abs(u - 0.5) - 0.041) / 0.017, (v - 0.337) / 0.006);
    const eye = smooth((1 - eyeDistance) * 8) * face;
    const iris = smooth((1 - Math.hypot((Math.abs(u - 0.5) - 0.041) / 0.004, (v - 0.337) / 0.005)) * 8) * eye;
    const brow = smooth((1 - Math.hypot((Math.abs(u - 0.5) - 0.041) / 0.022, (v - 0.316) / 0.004)) * 8) * face;
    const mouth = smooth((1 - Math.hypot((u - 0.5) / 0.025, (v - 0.412) / 0.005)) * 8) * face;
    const nose = Math.exp(-(((u - 0.514) / 0.012) ** 2 + ((v - 0.38) / 0.027) ** 2));
    const faceX = (u - 0.5) / 0.105, faceY = (v - 0.355) / 0.157;
    const normalZ = Math.sqrt(Math.max(0, 1 - faceX * faceX - faceY * faceY));
    const faceShade = face * (34 * normalZ - 26 * faceX - 10 * faceY - 21);
    const sockets = Math.exp(-(((Math.abs(u - 0.5) - 0.041) / 0.024) ** 2 + ((v - 0.333) / 0.017) ** 2));
    const chinShadow = neck * (1 - face) * 25 * Math.exp(-(((v - 0.50) / 0.035) ** 2));
    const skinColor = [149 + 76 * light + texture - 18 * nose + faceShade - 12 * sockets - chinShadow,
      88 + 66 * light + texture - 17 * nose + faceShade * 0.82 - 10 * sockets - chinShadow * 0.8,
      70 + 52 * light + texture - 13 * nose + faceShade * 0.72 - 8 * sockets - chinShadow * 0.65];
    const subject = skinColor.map((value, channel) => {
      let color = hairCloth[channel]! * (1 - skin) + value * skin;
      color = color * (1 - eye) + [202, 188, 174][channel]! * eye;
      color = color * (1 - iris) + [52, 49, 39][channel]! * iris;
      color = color * (1 - brow) + [51, 35, 30][channel]! * brow;
      return color * (1 - mouth) + [130, 64, 57][channel]! * mouth;
    });
    const index = y * width + x, offset = index * 4;
    alpha[index] = Math.round(coverage * 255);
    for (let c = 0; c < 3; c += 1) {
      background[offset + c] = bg[c]!;
      const foreground = Math.max(0, Math.min(255, Math.round(subject[c]!)));
      rgba[offset + c] = coverage === 0 ? background[offset + c]! : coverage === 1 ? foreground
        : encoded(linear[background[offset + c]!]! * (1 - coverage) + linear[foreground]! * coverage);
    }
    background[offset + 3] = 255;
    rgba[offset + 3] = 255;
  }
  return { width, height, rgba, background, alpha };
}

/** Area averages preserve partial coverage when reducing the reference to a model-sized grid. */
export function downsampleSubjectAlpha(fixture: SubjectPortraitFixture, width: number, height: number): Uint8Array {
  const result = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const x0 = Math.floor(x * fixture.width / width), x1 = Math.floor((x + 1) * fixture.width / width);
    const y0 = Math.floor(y * fixture.height / height), y1 = Math.floor((y + 1) * fixture.height / height);
    let sum = 0, count = 0;
    for (let yy = y0; yy < y1; yy += 1) for (let xx = x0; xx < x1; xx += 1) {
      sum += fixture.alpha[yy * fixture.width + xx]!;
      count += 1;
    }
    result[y * width + x] = count ? Math.round(sum / count) : 0;
  }
  return result;
}
