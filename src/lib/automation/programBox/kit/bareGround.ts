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
  /** Writes the tint of a pixel into `into`. */
  readonly tintAt: (p: number, into: Float64Array) => void;
}

/** For each pixel how much of it is ground that hangs together with the bare one, 0 to 1. */
export function bareGround({ far, ground, high, reach, rim, room, rough, tintAt, wide }: Around): (p: number) => number {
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
  const like = LIKE + rough, /** The ground cells beside a cell, for each one that was asked for. */ grounds: (readonly number[] | undefined)[] = [];
  return (p) => {
    const cell = cellOf(p);
    if (far[p]! < rim) return isGround[cell]!;
    tintAt(p, own);
    const a = own[0]!, b = own[1]!;
    let off = isGround[cell] ? offOf(cell, a, b) : Infinity;
    if (off > like) for (const to of (grounds[cell] ??= besides(cell).filter((one) => isGround[one]))) off = Math.min(off, offOf(to, a, b));
    return Math.min(1, Math.max(0, 2 - off / like));
  };
}
