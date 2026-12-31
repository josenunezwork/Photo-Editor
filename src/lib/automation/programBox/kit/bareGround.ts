/** The ground beside a thing, as far as it goes on without a step in its color: a hand, a cookie or a spoon that lies there is none of it, and neither is what lies wholly behind one. */

/** So many cells lie on the way from the thing out to the bare ground; and so much its tint, the color for its light, changes at most from cell to cell. Light fades slowly, and a shadow changes the light and not the tint. */
const CELLS = 50, STEP = 0.012;
/** A pixel within so much of the tint of the ground beside it is that ground; past twice as much it is none. */
const LIKE = 0.02;

export interface Around {
  readonly wide: number; readonly high: number;
  /** How far each pixel lies from the thing; 0 on it. */
  readonly far: Float32Array;
  /** The shine ends here, and bare ground is looked for from here to `room`. */
  readonly reach: number; readonly room: number;
  /** So close to the thing its shine is strong, and a step in color says nothing. */
  readonly rim: number;
  /** The tint of the bare ground, and how much it varies by itself. */
  readonly ground: readonly [number, number]; readonly rough: number;
  /** From the tint of the ground to that of the thing, one long: so far along it a tint can be light of the thing. */
  readonly way: readonly [number, number];
  /** Writes the tint of a pixel into `into`. */
  readonly tintAt: (p: number, into: Float64Array) => void;
}

/** For each pixel how much of it is ground that hangs together with the bare one, 0 to 1, and how much of its tint can have come from the thing. */
export function bareGround({ far, ground, high, reach, rim, room, rough, tintAt, way, wide }: Around): { readonly isGround: (p: number) => number; readonly isThrown: (p: number) => number } {
  const by = Math.max(2, Math.round(reach / CELLS)), long = Math.ceil(wide / by), many = long * Math.ceil(high / by), count = new Uint32Array(many), tint = new Float32Array(many * 2), away = new Float32Array(many), own = new Float64Array(2), isGround = new Uint8Array(many);
  const cellOf = (p: number): number => Math.floor(Math.floor(p / wide) / by) * long + Math.floor(p % wide / by);
  for (let y = 0, p = 0; p < far.length; y += 1) for (let x = 0, row = Math.floor(y / by) * long; x < wide; x += 1, p += 1) if (far[p]! > 0 && far[p]! <= room) { const cell = row + Math.floor(x / by); tintAt(p, own); count[cell]! += 1; tint[cell * 2]! += own[0]!; tint[cell * 2 + 1]! += own[1]!; away[cell]! += far[p]!; }
  for (let cell = 0; cell < many; cell += 1) if (count[cell]) { tint[cell * 2]! /= count[cell]!; tint[cell * 2 + 1]! /= count[cell]!; away[cell]! /= count[cell]!; }
  const offOf = (cell: number, a: number, b: number): number => { const u = tint[cell * 2]! - a, v = tint[cell * 2 + 1]! - b; return Math.sqrt(u * u + v * v); }, step = STEP + rough;
  const besides = (cell: number): number[] => { const x = cell % long, all: number[] = []; for (let v = -long; v <= long; v += long) for (let u = -1; u <= 1; u += 1) if ((u || v) && x + u >= 0 && x + u < long && cell + v >= 0 && cell + v < many && count[cell + v + u]) all.push(cell + v + u); return all; };
  let edge: number[] = [];
  // Any place with the tint of the bare ground is a start, for in a handle the ground hangs together with nothing.
  for (let cell = 0; cell < many; cell += 1) if (count[cell] && offOf(cell, ...ground) < step) { isGround[cell] = 1; edge.push(cell); }
  while (edge.length) {
    const next: number[] = [];
    for (const cell of edge) for (const to of besides(cell)) if (!isGround[to] && offOf(to, tint[cell * 2]!, tint[cell * 2 + 1]!) < step) { isGround[to] = 1; next.push(to); }
    edge = next;
  }
  // At the thing itself: what lies between it and the ground.
  const close = [...isGround.keys()].filter((cell) => count[cell] && !isGround[cell] && away[cell]! < rim + by).sort((one, other) => away[other]! - away[one]!);
  for (const cell of close) if (besides(cell).some((to) => isGround[to] && away[to]! > away[cell]!)) isGround[cell] = 1;
  // Light that a thing throws gets weaker on its way out. What is stronger farther off than nearer, the brown shade of a curtain behind a clay bowl, was there before, and so was what is left of it where the shine has ended.
  const thrown = new Float32Array(many), rest = new Float32Array(many).fill(NaN), share = new Float32Array(many), outward = [...count.keys()].filter((cell) => count[cell]).sort((one, other) => away[one]! - away[other]!), tintOf = (cell: number): number => Math.max(0, (tint[cell * 2]! - ground[0]) * way[0] + (tint[cell * 2 + 1]! - ground[1]) * way[1]);
  for (const cell of outward) { const nearer = away[cell]! < rim ? [] : besides(cell).filter((to) => away[to]! < away[cell]!); thrown[cell] = Math.min(tintOf(cell), nearer.length ? Math.max(...nearer.map((to) => thrown[to]!)) : Infinity); }
  for (const cell of [...outward].reverse()) {
    if (away[cell]! > reach) { rest[cell] = thrown[cell]!; continue; }
    const known = besides(cell).filter((to) => away[to]! > away[cell]! && !Number.isNaN(rest[to]!));
    if (known.length) rest[cell] = Math.min(thrown[cell]!, known.reduce((sum, to) => sum + rest[to]!, 0) / known.length);
  }
  for (const cell of outward) { const all = tintOf(cell); share[cell] = all > 0 ? (thrown[cell]! - (rest[cell]! || 0)) / all : 1; }
  const soft = share.map((own, cell) => { if (!count[cell]) return 0; const near = besides(cell); return near.reduce((sum, to) => sum + share[to]!, own) / (near.length + 1); });
  /** Between the middles of the cells it goes over from one to the next. */
  const isThrown = (p: number): number => {
    const x = (p % wide + 0.5) / by - 0.5, y = (Math.floor(p / wide) + 0.5) / by - 0.5, left = Math.floor(x), top = Math.floor(y);
    let sum = 0, all = 0;
    for (let v = 0; v < 2; v += 1) for (let u = 0; u < 2; u += 1) { const cell = (top + v) * long + left + u, much = (u ? x - left : 1 - x + left) * (v ? y - top : 1 - y + top); if (left + u >= 0 && left + u < long && top + v >= 0 && cell < many && count[cell]) { sum += soft[cell]! * much; all += much; } }
    return all > 0 ? sum / all : 1;
  };
  const like = LIKE + rough, /** The ground cells beside a cell, for each one that was asked for. */ grounds: (readonly number[] | undefined)[] = [];
  return { isThrown, isGround: (p) => {
    const cell = cellOf(p);
    if (far[p]! < rim) return isGround[cell]!;
    tintAt(p, own);
    const a = own[0]!, b = own[1]!;
    let off = isGround[cell] ? offOf(cell, a, b) : Infinity;
    if (off > like) for (const to of (grounds[cell] ??= besides(cell).filter((one) => isGround[one]))) off = Math.min(off, offOf(to, a, b));
    return Math.min(1, Math.max(0, 2 - off / like));
  } };
}
