import type { MarkedHealPoint, SpotHealRect } from '@/lib/automation/generalImage/markedSpotHealContract';

export const SPOT_FIXTURE_SIZE = { width: 191, height: 157 };
export const SPOT_FIXTURE_RGB = [166, 152, 132] as const;
export const SPOT_FIXTURE_INK = [21, 32, 43] as const;
export const SPOT_FIXTURE_POINTS: readonly MarkedHealPoint[] = Array.from({ length: 12 }, (_, i) => ({
  x: 27 + i % 4 * 37, y: 29 + Math.floor(i / 4) * 41, radius: 5,
}));

export function makeSpotFixture(points: readonly MarkedHealPoint[]) {
  const { width, height } = SPOT_FIXTURE_SIZE;
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set([...SPOT_FIXTURE_RGB, 255], i);
  for (const point of points) {
    for (let y = point.y - 1; y <= point.y + 1; y += 1) {
      for (let x = point.x - 1; x <= point.x + 1; x += 1) {
        data.set(SPOT_FIXTURE_INK, (y * width + x) * 4);
      }
    }
  }
  return { width, height, data };
}

export function assertSpotExterior(
  before: Uint8Array, after: Uint8Array, points: readonly MarkedHealPoint[], excluded: readonly SpotHealRect[] = [],
) {
  let exterior = 0;
  let alpha = 0;
  let changes = 0;
  for (let i = 0; i < before.length; i += 4) {
    const x = (i / 4) % SPOT_FIXTURE_SIZE.width;
    const y = Math.floor(i / (4 * SPOT_FIXTURE_SIZE.width));
    if (before[i + 3] !== after[i + 3]) alpha += 1;
    if (before[i] === after[i] && before[i + 1] === after[i + 1] && before[i + 2] === after[i + 2]) continue;
    changes += 1;
    if (!points.some(point => Math.hypot(x - point.x, y - point.y) < point.radius)
      || excluded.some(r => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h)) exterior += 1;
  }
  return { exterior, alpha, changes };
}
