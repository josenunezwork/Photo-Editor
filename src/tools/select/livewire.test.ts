import { describe, expect, it } from 'vitest';

import {
  DEFAULT_LIVEWIRE_PADDING,
  DIRECTION_UNDEFINED,
  MAX_LIVEWIRE_REGION_PIXELS,
  NO_LINK,
  OMEGA_D,
  OMEGA_G,
  SEED_LINK,
  buildCostMap,
  computeLivewireField,
  computeLivewireLinkField,
  decimatePath,
  directionPenalty,
  linkCost,
  livewirePath,
  livewireRegion,
  regionContainsPoint,
  regionExceedsBudget,
  traceLivewirePath,
  type LivewireCostMap,
  type LivewireSource,
} from './livewire';

function solidImage(width: number, height: number, fill: number): LivewireSource {
  const data = new Uint8Array(width * height * 4);

  for (let index = 0; index < width * height; index += 1) {
    data[index * 4] = fill;
    data[index * 4 + 1] = fill;
    data[index * 4 + 2] = fill;
    data[index * 4 + 3] = 255;
  }

  return { data, height, width };
}

/** Vertical black/white step edge: columns < edgeX are black. */
function verticalEdgeImage(width: number, height: number, edgeX: number): LivewireSource {
  const image = solidImage(width, height, 0);

  for (let y = 0; y < height; y += 1) {
    for (let x = edgeX; x < width; x += 1) {
      const index = (y * width + x) * 4;
      image.data[index] = 255;
      image.data[index + 1] = 255;
      image.data[index + 2] = 255;
    }
  }

  return image;
}

/** Horizontal black/white step edge: rows < edgeY are black. */
function horizontalEdgeImage(width: number, height: number, edgeY: number): LivewireSource {
  const image = solidImage(width, height, 0);

  for (let y = edgeY; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      image.data[index] = 255;
      image.data[index + 1] = 255;
      image.data[index + 2] = 255;
    }
  }

  return image;
}

function fullRegion(source: LivewireSource) {
  return { height: source.height, width: source.width, x: 0, y: 0 };
}

function costMapOf(gradient: number[], direction: number[], width: number, height: number): LivewireCostMap {
  return {
    direction: Uint8Array.from(direction),
    gradient: Uint8Array.from(gradient),
    height,
    width,
    x: 0,
    y: 0,
  };
}

describe('directionPenalty (GIMP direction_value LUT)', () => {
  it('reproduces every LUT row', () => {
    for (const i of [0, 1, 63, 64, 126, 127, 128, 191, 192, 254]) {
      expect(directionPenalty(i, 0), `dv[${i}][0]`).toBe((127 - Math.abs(127 - i)) * 2);
      expect(directionPenalty(i, 1), `dv[${i}][1]`).toBe(Math.abs(127 - i) * 2);
      expect(directionPenalty(i, 2), `dv[${i}][2]`).toBe(Math.abs(191 - i) * 2);
      expect(directionPenalty(i, 3), `dv[${i}][3]`).toBe(Math.abs(63 - i) * 2);
    }
  });

  it('pins the free and worst orientations per link class', () => {
    // Vertical links are free along a vertical edge (horizontal gradient) and
    // worst across a horizontal edge (vertical gradient).
    expect(directionPenalty(0, 0)).toBe(0);
    expect(directionPenalty(127, 0)).toBe(254);
    // Horizontal links are the mirror image.
    expect(directionPenalty(127, 1)).toBe(0);
    expect(directionPenalty(0, 1)).toBe(254);
    // "\" diagonal is free at a 135 degree gradient, "/" at 45 degrees.
    expect(directionPenalty(191, 2)).toBe(0);
    expect(directionPenalty(63, 3)).toBe(0);
  });

  it('charges the flat maximum for the undefined-direction sentinel', () => {
    for (let linkClass = 0; linkClass < 4; linkClass += 1) {
      expect(directionPenalty(DIRECTION_UNDEFINED, linkClass)).toBe(255);
    }
  });

  it('keeps the GIMP weights', () => {
    expect(OMEGA_G).toBe(0.8);
    expect(OMEGA_D).toBe(0.2);
  });
});

describe('linkCost', () => {
  // 3x3 fixture; hand-computed against GIMP_ALGORITHMS.md §5.9.2.
  //   gradient: centre 255 (strong edge), right neighbour 0 (flat)
  //   direction: centre 127 (vertical gradient), right neighbour 0
  const map = costMapOf(
    [0, 0, 0, 200, 255, 0, 0, 0, 0],
    [0, 0, 0, 127, 127, 0, 0, 0, 0],
    3,
    3,
  );

  it('computes a cardinal link by hand', () => {
    // 4 -> 5 is link index 2 (right, class 1 horizontal).
    // gradCost(5) = 255 - 0 = 255; base = 255.
    // dv[127][1] = 0, dv[0][1] = 254.
    const expected = 255 * OMEGA_G + (0 + 254) * OMEGA_D;
    expect(linkCost(map, 4, 5, 2)).toBeCloseTo(expected, 10);
    expect(expected).toBeCloseTo(254.8, 10);
  });

  it('computes a cardinal link into a strong edge by hand', () => {
    // 3 -> 4 is link index 2 (right, class 1). gradCost(4) = 0.
    // dv[127][1] = 0 for both endpoints.
    expect(linkCost(map, 3, 4, 2)).toBeCloseTo(0, 10);
  });

  it('charges diagonal links the sqrt(2) length premium, floored', () => {
    // 4 -> 8 is link index 3 (down-right, class 2 "\").
    // gradCost(8) = 255; base = floor(255 * sqrt2) = 360.
    // dv[127][2] = |191-127|*2 = 128; dv[0][2] = 382.
    const expected = 360 * OMEGA_G + (128 + 382) * OMEGA_D;
    expect(linkCost(map, 4, 8, 3)).toBeCloseTo(expected, 10);
    expect(Math.floor(255 * Math.SQRT2)).toBe(360);
  });

  it('reads the gradient at the entered pixel, not the source pixel', () => {
    // 5 -> 4 (link 6, left) enters the strong edge: gradCost = 0.
    // 4 -> 5 (link 2, right) leaves it: gradCost = 255.
    expect(linkCost(map, 5, 4, 6)).toBeLessThan(linkCost(map, 4, 5, 2));
  });
});

describe('buildCostMap', () => {
  it('reports a strong gradient on a step edge and none in flat regions', () => {
    const source = verticalEdgeImage(32, 16, 16);
    const map = buildCostMap(source, fullRegion(source));
    const at = (x: number, y: number) => map.gradient[y * map.width + x] ?? 0;

    expect(at(15, 8)).toBeGreaterThan(120);
    expect(at(16, 8)).toBeGreaterThan(120);
    expect(at(4, 8)).toBe(0);
    expect(at(28, 8)).toBe(0);
  });

  it('quantizes a horizontal gradient to direction 0 and a vertical one to 127', () => {
    const vertical = verticalEdgeImage(32, 16, 16);
    const verticalMap = buildCostMap(vertical, fullRegion(vertical));
    // A vertical edge has a purely horizontal gradient -> orientation 0.
    expect(verticalMap.direction[8 * 32 + 15]).toBe(0);

    const horizontal = horizontalEdgeImage(32, 16, 8);
    const horizontalMap = buildCostMap(horizontal, fullRegion(horizontal));
    expect(horizontalMap.direction[7 * 32 + 16]).toBe(127);
  });

  it('marks flat pixels with the undefined-direction sentinel', () => {
    const source = solidImage(16, 16, 128);
    const map = buildCostMap(source, fullRegion(source));

    expect(Array.from(map.gradient).every((value) => value === 0)).toBe(true);
    expect(Array.from(map.direction).every((value) => value === DIRECTION_UNDEFINED)).toBe(true);
  });

  it('raises weak edges as contrast increases and suppresses them as it drops', () => {
    const source = solidImage(24, 24, 100);

    for (let y = 0; y < 24; y += 1) {
      for (let x = 12; x < 24; x += 1) {
        const index = (y * 24 + x) * 4;
        source.data[index] = 108;
        source.data[index + 1] = 108;
        source.data[index + 2] = 108;
      }
    }

    const neutral = buildCostMap(source, fullRegion(source), { contrast: 50 });
    const hot = buildCostMap(source, fullRegion(source), { contrast: 100 });
    const cold = buildCostMap(source, fullRegion(source), { contrast: 0 });
    const at = (map: LivewireCostMap) => map.gradient[12 * 24 + 11] ?? 0;

    expect(at(hot)).toBeGreaterThan(at(neutral));
    expect(at(cold)).toBeLessThan(at(neutral));
  });

  it('is windowed: a sub-region reproduces the full-document map exactly', () => {
    const source = verticalEdgeImage(48, 48, 24);
    const full = buildCostMap(source, fullRegion(source));
    const window = buildCostMap(source, { height: 20, width: 20, x: 14, y: 14 });

    for (let y = 0; y < window.height; y += 1) {
      for (let x = 0; x < window.width; x += 1) {
        const windowIndex = y * window.width + x;
        const fullIndex = (y + window.y) * full.width + (x + window.x);
        expect(window.gradient[windowIndex], `gradient at ${x},${y}`).toBe(full.gradient[fullIndex]);
        expect(window.direction[windowIndex], `direction at ${x},${y}`).toBe(full.direction[fullIndex]);
      }
    }
  });
});

describe('computeLivewireField / traceLivewirePath', () => {
  it('hugs a vertical edge instead of cutting across flat ground', () => {
    const source = verticalEdgeImage(40, 40, 20);
    const map = buildCostMap(source, fullRegion(source));
    const path = livewirePath(map, { x: 20, y: 4 }, { x: 20, y: 34 });

    expect(path.length).toBeGreaterThan(2);
    expect(path[0]).toEqual({ x: 20, y: 4 });
    expect(path[path.length - 1]).toEqual({ x: 20, y: 34 });

    for (const point of path) {
      // The strong-gradient corridor is 19..20; the path must never wander off it.
      expect(Math.abs(point.x - 20), `x drift at y=${point.y}`).toBeLessThanOrEqual(1);
    }
  });

  it('snaps onto the edge when the endpoints straddle flat ground', () => {
    const source = verticalEdgeImage(40, 40, 20);
    const map = buildCostMap(source, fullRegion(source));
    const path = livewirePath(map, { x: 20, y: 5 }, { x: 25, y: 30 });
    const onEdge = path.filter((point) => Math.abs(point.x - 20) <= 1).length;

    expect(path.length).toBeGreaterThan(10);
    // The cheapest route runs down the edge and only then crosses to the target.
    expect(onEdge / path.length).toBeGreaterThan(0.6);
  });

  it('produces an 8-connected chain with no repeated pixels', () => {
    const source = verticalEdgeImage(40, 40, 20);
    const map = buildCostMap(source, fullRegion(source));
    const path = livewirePath(map, { x: 20, y: 4 }, { x: 22, y: 34 });
    const seen = new Set<string>();

    for (let index = 0; index < path.length; index += 1) {
      const point = path[index];
      expect(point).toBeDefined();
      const key = `${point?.x},${point?.y}`;
      expect(seen.has(key), `repeat at ${key}`).toBe(false);
      seen.add(key);

      if (index > 0) {
        const previous = path[index - 1];
        expect(Math.abs((point?.x ?? 0) - (previous?.x ?? 0))).toBeLessThanOrEqual(1);
        expect(Math.abs((point?.y ?? 0) - (previous?.y ?? 0))).toBeLessThanOrEqual(1);
      }
    }
  });

  it('marks the seed and leaves unreachable pixels unlinked outside the region', () => {
    const source = verticalEdgeImage(16, 16, 8);
    const map = buildCostMap(source, fullRegion(source));
    const field = computeLivewireField(map, { x: 8, y: 2 });

    expect(field.link[2 * 16 + 8]).toBe(SEED_LINK);
    expect(field.cost[2 * 16 + 8]).toBe(0);
    expect(traceLivewirePath(field, { x: 40, y: 40 })).toEqual([]);
    expect(NO_LINK).toBe(-2);
  });

  it('windowed pathfinding matches the full-document path', () => {
    const source = verticalEdgeImage(64, 64, 32);
    const seed = { x: 32, y: 20 };
    const target = { x: 32, y: 44 };
    const fullPath = livewirePath(buildCostMap(source, fullRegion(source)), seed, target);
    const region = livewireRegion(seed, target, { height: 64, width: 64 }, 8);
    const windowPath = livewirePath(buildCostMap(source, region), seed, target);

    expect(windowPath.length).toBeGreaterThan(2);
    expect(windowPath).toEqual(fullPath);
  });

  it('matches an exact binary-heap Dijkstra reference on textured scenes and max-cost edges (no 2048 bucket wrap)', () => {
    // Reference binary-heap Dijkstra using exact float64 linkCost to verify
    // Dial's 4096-bucket circular queue produces identical shortest-path costs
    // and traced paths without bucket wrap-around at max edge cost 2204.
    const LINK_DX = [0, 1, 1, 1, 0, -1, -1, -1];
    const LINK_DY = [-1, -1, 0, 1, 1, 1, 0, -1];
    const referenceDijkstra = (map: LivewireCostMap, seed: { x: number; y: number }) => {
      const { width, height } = map;
      const count = width * height;
      const cost = new Float64Array(count).fill(Number.POSITIVE_INFINITY);
      const link = new Int8Array(count).fill(NO_LINK);
      const settled = new Uint8Array(count);
      const sx = Math.max(0, Math.min(width - 1, Math.floor(seed.x) - map.x));
      const sy = Math.max(0, Math.min(height - 1, Math.floor(seed.y) - map.y));
      const seedIdx = sy * width + sx;
      const heap = new Int32Array(count);
      const pos = new Int32Array(count).fill(-1);
      let size = 0;
      const up = (i: number) => {
        while (i > 0) {
          const p = (i - 1) >> 1;
          if (cost[heap[i]!]! >= cost[heap[p]!]!) break;
          const a = heap[i]!;
          const b = heap[p]!;
          heap[i] = b;
          pos[b] = i;
          heap[p] = a;
          pos[a] = p;
          i = p;
        }
      };
      const down = (i: number) => {
        for (;;) {
          const l = i * 2 + 1;
          if (l >= size) break;
          const r = l + 1;
          const s = r < size && cost[heap[r]!]! < cost[heap[l]!]! ? r : l;
          if (cost[heap[s]!]! >= cost[heap[i]!]!) break;
          const a = heap[i]!;
          const b = heap[s]!;
          heap[i] = b;
          pos[b] = i;
          heap[s] = a;
          pos[a] = s;
          i = s;
        }
      };
      const push = (n: number) => {
        if (pos[n]! >= 0) {
          up(pos[n]!);
          return;
        }
        heap[size] = n;
        pos[n] = size;
        size += 1;
        up(size - 1);
      };
      cost[seedIdx] = 0;
      link[seedIdx] = SEED_LINK;
      push(seedIdx);
      while (size > 0) {
        const u = heap[0]!;
        size -= 1;
        pos[u] = -1;
        if (size > 0) {
          const last = heap[size]!;
          heap[0] = last;
          pos[last] = 0;
          down(0);
        }
        if (settled[u]) continue;
        settled[u] = 1;
        const y = (u / width) | 0;
        const x = u - y * width;
        for (let k = 0; k < 8; k += 1) {
          const nx = x + LINK_DX[k]!;
          const ny = y + LINK_DY[k]!;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const v = ny * width + nx;
          if (settled[v]) continue;
          const cand = cost[u]! + linkCost(map, u, v, k);
          if (cand < cost[v]!) {
            cost[v] = cand;
            link[v] = k;
            push(v);
          }
        }
      }
      return { cost, link };
    };

    // Case 1: Explicit worst-case diagonal edge cost 2204 (440.8 in float units)
    // where 2048-bucket Dial wraps (2204 % 2048 = 156) and chooses the wrong path.
    const worstCaseMap = costMapOf(
      [
        0, 200, 0,
        200, 0, 0,
        0, 0, 0,
      ],
      [
        0, 0, 0,
        0, 0, 0,
        0, 0, 0,
      ],
      3,
      3,
    );
    // Single diagonal step 0 -> 4 has integer cost floor(255*sqrt2)*4 + 382 + 382 = 2204 (440.8).
    expect(linkCost(worstCaseMap, 0, 4, 3)).toBeCloseTo(2204 * OMEGA_D, 10);
    const worstDial = computeLivewireField(worstCaseMap, { x: 0, y: 0 });
    const worstRef = referenceDijkstra(worstCaseMap, { x: 0, y: 0 });
    for (let i = 0; i < 9; i += 1) {
      expect(worstDial.cost[i]).toBeCloseTo(worstRef.cost[i]!, 4);
    }

    // Case 2: Textured curved synthetic boundary (256x256).
    const width = 256;
    const height = 256;
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const dx = (x - 128) / 80;
        const dy = (y - 128) / 68;
        const inside = dx * dx + dy * dy < 1 + 0.08 * Math.sin((x + y) * 0.06);
        const tex = ((x * 17 + y * 31) & 15) - 7;
        const v = Math.max(0, Math.min(255, (inside ? 215 : 38) + tex));
        const off = (y * width + x) * 4;
        data[off] = v;
        data[off + 1] = v;
        data[off + 2] = v;
        data[off + 3] = 255;
      }
    }
    const map = buildCostMap({ width, height, data }, { x: 0, y: 0, width, height }, { contrast: 50 });
    const seed = { x: 48, y: 128 };
    const dialField = computeLivewireField(map, seed);
    const linkOnly = computeLivewireLinkField(map, seed);
    const refField = referenceDijkstra(map, seed);

    expect(Array.from(linkOnly.link)).toEqual(Array.from(dialField.link));
    expect(linkOnly.seed).toEqual(dialField.seed);

    let maxRelErr = 0;
    for (let i = 0; i < width * height; i += 1) {
      const refVal = refField.cost[i]!;
      const gotVal = dialField.cost[i]!;
      const relErr = refVal > 0 ? Math.abs(gotVal - refVal) / refVal : Math.abs(gotVal);
      if (relErr > maxRelErr) maxRelErr = relErr;
    }
    expect(maxRelErr).toBeLessThan(1e-6);

    const targets = [
      { x: 208, y: 128 },
      { x: 128, y: 60 },
      { x: 128, y: 196 },
      { x: 185, y: 80 },
    ];
    for (const target of targets) {
      const dialPath = traceLivewirePath(dialField, target);
      const refPath = traceLivewirePath({ map, seed: dialField.seed, link: refField.link }, target);
      expect(dialPath).toEqual(refPath);
    }
  });

  it('handles a 1x1 region cleanly', () => {
    const source = solidImage(1, 1, 128);
    const map = buildCostMap(source, fullRegion(source));
    const field = computeLivewireField(map, { x: 0, y: 0 });
    expect(field.cost[0]).toBe(0);
    expect(field.link[0]).toBe(SEED_LINK);
    expect(traceLivewirePath(field, { x: 0, y: 0 })).toEqual([{ x: 0, y: 0 }]);
  });
});

describe('livewireRegion', () => {
  it('pads the anchor/cursor box and clamps it to the document', () => {
    const region = livewireRegion({ x: 100, y: 120 }, { x: 140, y: 90 }, { height: 500, width: 400 }, 20);

    expect(region).toEqual({ height: 70, width: 80, x: 80, y: 70 });
  });

  it('never leaves the document on a corner anchor', () => {
    const region = livewireRegion({ x: 0, y: 0 }, { x: 5, y: 5 }, { height: 40, width: 40 });

    expect(region.x).toBe(0);
    expect(region.y).toBe(0);
    expect(region.width).toBeLessThanOrEqual(40);
    expect(region.height).toBeLessThanOrEqual(40);
    expect(DEFAULT_LIVEWIRE_PADDING).toBe(64);
  });

  it('answers containment on the half-open pixel box', () => {
    const region = { height: 10, width: 10, x: 5, y: 5 };

    expect(regionContainsPoint(region, { x: 5, y: 5 })).toBe(true);
    expect(regionContainsPoint(region, { x: 14.9, y: 14.9 })).toBe(true);
    expect(regionContainsPoint(region, { x: 15, y: 10 })).toBe(false);
    expect(regionContainsPoint(region, { x: 4, y: 10 })).toBe(false);
  });

  it('flags regions above the solver budget', () => {
    expect(regionExceedsBudget({ height: 1000, width: 1000, x: 0, y: 0 })).toBe(false);
    expect(regionExceedsBudget({ height: 3000, width: 4000, x: 0, y: 0 })).toBe(true);
    expect(MAX_LIVEWIRE_REGION_PIXELS).toBe(1_500_000);
  });
});

describe('decimatePath', () => {
  it('collapses a straight run to its endpoints', () => {
    const points = Array.from({ length: 40 }, (_, index) => ({ x: index, y: 10 }));

    expect(decimatePath(points, 0.75)).toEqual([{ x: 0, y: 10 }, { x: 39, y: 10 }]);
  });

  it('keeps a corner that exceeds the tolerance', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 5, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 5 },
      { x: 10, y: 10 },
    ];

    expect(decimatePath(points, 0.75)).toEqual([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }]);
  });

  it('drops deviations inside the tolerance and keeps those outside it', () => {
    const inside = [{ x: 0, y: 0 }, { x: 5, y: 0.5 }, { x: 10, y: 0 }];
    const outside = [{ x: 0, y: 0 }, { x: 5, y: 2 }, { x: 10, y: 0 }];

    expect(decimatePath(inside, 0.75)).toHaveLength(2);
    expect(decimatePath(outside, 0.75)).toHaveLength(3);
  });

  it('returns a defensive copy and never drops fewer than two points', () => {
    const points = [{ x: 1, y: 2 }, { x: 3, y: 4 }];
    const result = decimatePath(points, 0.75);

    expect(result).toEqual(points);
    expect(result[0]).not.toBe(points[0]);
    expect(decimatePath([{ x: 1, y: 1 }], 0.75)).toHaveLength(1);
    expect(decimatePath([], 0.75)).toEqual([]);
  });

  it('shrinks a dense pixel trace by an order of magnitude', () => {
    const source = verticalEdgeImage(80, 80, 40);
    const map = buildCostMap(source, fullRegion(source));
    const path = livewirePath(map, { x: 40, y: 4 }, { x: 40, y: 74 });
    const decimated = decimatePath(path, 0.75);

    expect(path.length).toBeGreaterThan(60);
    expect(decimated.length).toBeLessThan(path.length / 5);
    expect(decimated[0]).toEqual(path[0]);
    expect(decimated[decimated.length - 1]).toEqual(path[path.length - 1]);
  });

  it('leaves the path untouched at zero tolerance', () => {
    const points = [{ x: 0, y: 0 }, { x: 5, y: 0.1 }, { x: 10, y: 0 }];

    expect(decimatePath(points, 0)).toEqual(points);
  });
});

describe('transparent silhouette edges', () => {
  it('snaps to an opaque black (0,0,0,255) silhouette over transparent (0,0,0,0)', () => {
    const width = 40;
    const height = 40;
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 20; x < width; x += 1) {
        // Same RGB (0, 0, 0) as the transparent left half; only alpha changes.
        data[(y * width + x) * 4 + 3] = 255;
      }
    }
    const source: LivewireSource = { data, width, height };
    const map = buildCostMap(source, fullRegion(source));
    const at = (x: number, y: number) => map.gradient[y * width + x] ?? 0;

    expect(at(19, 20)).toBeGreaterThan(120);
    expect(at(20, 20)).toBeGreaterThan(120);
    expect(map.direction[20 * width + 19]).toBe(0);
    expect(at(5, 20)).toBe(0);
    expect(at(35, 20)).toBe(0);

    // Path between two points offset to the left of the silhouette should pull onto x=19..20.
    const path = livewirePath(map, { x: 15, y: 4 }, { x: 15, y: 35 });
    const midpoints = path.filter((point) => point.y >= 12 && point.y <= 28);
    expect(midpoints.length).toBeGreaterThan(10);
    expect(midpoints.every((point) => point.x >= 18 && point.x <= 21)).toBe(true);
  });

  it('stays bit-identical on fully opaque images', () => {
    const source = verticalEdgeImage(32, 24, 16);
    const map = buildCostMap(source, fullRegion(source));
    // Verify opaque pixels follow the unchanged luminance-only gradient and orientation values.
    const atGrad = (x: number, y: number) => map.gradient[y * 32 + x] ?? 0;
    const atDir = (x: number, y: number) => map.direction[y * 32 + x] ?? 0;

    expect(atGrad(15, 12)).toBeGreaterThan(120);
    expect(atGrad(16, 12)).toBeGreaterThan(120);
    expect(atDir(15, 12)).toBe(0);
    expect(atGrad(0, 0)).toBe(0);
    expect(atDir(0, 0)).toBe(DIRECTION_UNDEFINED);
  });
});
