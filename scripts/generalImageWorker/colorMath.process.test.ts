import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { resolveIsolatedPython } from '../gate/pythonRuntime.mjs';
import {
  deltaE2000Lab, labToLinearRgb, linearLuma709, linearRgbToOklab, linearToSrgb, oklabToLinearRgb,
  oklabToOklch, oklchToOklab, SRGB8_TO_LINEAR, srgb8ToLab, srgbLuma601, srgbLuma709,
} from '@/lib/marketplace/color';

const python = resolveIsolatedPython();
const hasNumpy = spawnSync(python, ['-IB', '-c', 'import numpy'], { stdio: 'ignore' }).status === 0;
const peer = fileURLToPath(new URL('./colorMath.py', import.meta.url));
const parityProbe = `
import json, runpy, sys
import numpy as np

c = runpy.run_path(sys.argv[1])
rgb = np.array(json.load(sys.stdin), dtype=np.uint8)
lin = c["SRGB8_TO_LINEAR"][rgb]
lab = c["srgb8_to_lab"](rgb)
oklab = c["linear_rgb_to_oklab"](lin)
lch = c["oklab_to_oklch"](oklab)
columns = dict(
    decode=lin,
    encode=c["linear_to_srgb"](lin),
    lab=lab,
    labInverse=c["lab_to_linear_rgb"](lab),
    oklab=oklab,
    oklabInverse=c["oklab_to_linear_rgb"](oklab),
    # Chroma and its Cartesian projection remain stable even where hue is undefined.
    oklch=lch[..., :2],
    polar=c["oklch_to_oklab"](lch),
    delta=c["delta_e2000_lab"](lab, np.roll(lab, -1, axis=0)),
    linear709=c["linear_luma709"](*lin.T),
    encoded709=c["srgb_luma709"](*rgb.T),
    encoded601=c["srgb_luma601"](*rgb.T),
)
print(json.dumps({key: column.ravel().tolist() for key, column in columns.items()}))
`;

it.skipIf(!hasNumpy)('matches isolated NumPy colour math across 1,000 sRGB colours', () => {
  const rgb: [number, number, number][] = [0, 255].flatMap(r =>
    [0, 255].flatMap(g => [0, 255].map(b => [r, g, b] as [number, number, number])));
  rgb.push([10, 11, 12], [200, 140, 100], [72, 40, 26], [255, 210, 180]);
  let seed = 153;
  function sample() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed >>> 24;
  }
  while (rgb.length < 1000) rgb.push([sample(), sample(), sample()]);

  const peerRun = spawnSync(python, ['-IB', '-c', parityProbe, peer], {
    input: JSON.stringify(rgb), encoding: 'utf8', timeout: 10_000,
  });
  expect(peerRun.error).toBeUndefined();
  expect(peerRun.status, peerRun.stderr).toBe(0);
  const actual = JSON.parse(peerRun.stdout) as Record<string, number[]>;
  const lin = rgb.map(pixel => pixel.map(code => SRGB8_TO_LINEAR[code]!) as [number, number, number]);
  const lab = rgb.map(pixel => srgb8ToLab(...pixel));
  const oklab = lin.map(pixel => linearRgbToOklab(...pixel));
  const lch = oklab.map(oklabToOklch);
  const expected = {
    decode: lin.flat(),
    encode: lin.flatMap(pixel => pixel.map(linearToSrgb)),
    lab: lab.flatMap(({ l, a, b }) => [l, a, b]),
    labInverse: lab.flatMap(labToLinearRgb),
    oklab: oklab.flatMap(({ l, a, b }) => [l, a, b]),
    oklabInverse: oklab.flatMap(oklabToLinearRgb),
    oklch: lch.flatMap(({ l, c }) => [l, c]),
    polar: lch.flatMap(value => {
      const { l, a, b } = oklchToOklab(value);
      return [l, a, b];
    }),
    delta: lab.map((value, i) => deltaE2000Lab(value, lab[(i + 1) % lab.length]!)),
    linear709: lin.map(pixel => linearLuma709(...pixel)),
    encoded709: rgb.map(pixel => srgbLuma709(...pixel)),
    encoded601: rgb.map(pixel => srgbLuma601(...pixel)),
  };
  for (const [key, values] of Object.entries(expected)) {
    const peerValues = actual[key]!;
    expect(peerValues, key).toHaveLength(values.length);
    const maxAbsDifference = Math.max(...values.map((value, i) => Math.abs(value - peerValues[i]!)));
    expect(maxAbsDifference, key).toBeLessThan(1e-5);
  }
});
