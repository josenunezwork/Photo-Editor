import type { CurvePt } from './paintByNumbersCurves';

interface Line { points: CurvePt[]; closed: boolean; strong: boolean }
export interface LineStrengthSpan { readonly strong: boolean; readonly from: number; readonly to: number }
export interface TrackedLine { readonly points: CurvePt[]; readonly closed: boolean; readonly spans: LineStrengthSpan[]; readonly originals: readonly Line[] }

function joinLines<T extends Line>(lines: readonly T[], matchStrength: boolean): Array<TrackedLine & { readonly sample: T }> {
  const LOOK = 9;
  const done: Array<TrackedLine & { readonly sample: T }> = lines
    .filter((line) => line.closed)
    .map((line) => ({ points: line.points, closed: true, spans: [{ strong: line.strong, from: 0, to: line.points.length }], originals: [line], sample: line }));
  const open = lines.filter((line) => !line.closed).map((line) => ({ ...line }));
  const ends = new Map<string, { line: number; tail: boolean; dx: number; dy: number }[]>();
  open.forEach(({ points }, line) => { for (const tail of [false, true]) {
    const p = tail ? points.at(-1)! : points[0]!; const q = tail ? points[Math.max(0, points.length - 1 - LOOK)]! : points[Math.min(points.length - 1, LOOK)]!; const size = Math.hypot(q.x - p.x, q.y - p.y) || 1;
    const key = `${p.x.toString()},${p.y.toString()}`; const list = ends.get(key) ?? []; list.push({ line, tail, dx: (q.x - p.x) / size, dy: (q.y - p.y) / size }); ends.set(key, list);
  } });
  const mate = new Map<string, readonly [number, boolean]>(); const name = (line: number, tail: boolean) => `${line.toString()}${tail ? 't' : 'h'}`;
  ends.forEach((list) => {
    const pairs = list.flatMap((a, i) => list.slice(i + 1).map((b) => ({ a, b, bend: a.dx * b.dx + a.dy * b.dy })))
      .filter(({ a, b, bend }) => (!matchStrength || open[a.line]!.strong === open[b.line]!.strong) && (bend < -0.55 || list.length === 2))
      .sort((p, q) => p.bend - q.bend);
    for (const { a, b } of pairs) { const x = name(a.line, a.tail); const y = name(b.line, b.tail); if (x === y || mate.has(x) || mate.has(y)) continue; mate.set(x, [b.line, b.tail]); mate.set(y, [a.line, a.tail]); }
  });
  const used = new Uint8Array(open.length);
  const walk = (line: number, fromTail: boolean) => {
    const points: CurvePt[] = []; const spans: Array<{ strong: boolean; from: number; to: number }> = []; const originals: Line[] = [];
    let at = line; let tail = fromTail; let closed = false;
    for (;;) {
      used[at] = 1; originals.push(open[at]!);
      const start = points.length ? points.length - 1 : 0;
      const part = tail ? [...open[at]!.points].reverse() : open[at]!.points;
      for (const p of points.length ? part.slice(1) : part) points.push(p);
      const end = points.length - 1;
      const st = open[at]!.strong;
      if (spans.at(-1)?.strong === st) spans.at(-1)!.to = end; else spans.push({ strong: st, from: start, to: end });
      const next = mate.get(name(at, !tail)); if (!next) break; if (used[next[0]]) { closed = next[0] === line; break; } [at, tail] = next;
    }
    if (closed) {
      points.pop();
      if (spans.length > 1 && spans[0]!.strong === spans.at(-1)!.strong) {
        const first = spans.shift()!; spans.at(-1)!.to = points.length + first.to;
      }
    }
    done.push({ points, closed, spans, originals, sample: open[line]! });
  };
  open.forEach((_, line) => { if (used[line]) return; if (!mate.has(name(line, false))) walk(line, false); else if (!mate.has(name(line, true))) walk(line, true); });
  open.forEach((_, line) => { if (!used[line]) walk(line, false); });
  return done;
}

/** At a crossing the two lines that go straight on become one. */
export function joinThrough<T extends Line>(lines: readonly T[]): T[] {
  return joinLines(lines, true).map(({ sample, points, closed }) => ({ ...sample, points, closed }));
}

/** Joins already-grouped lines across stroke-weight changes, keeping originals so untouched curves stay bit-for-bit intact. */
export function joinThroughAcrossStrength(lines: readonly Line[]): TrackedLine[] {
  return joinLines(joinThrough(lines), false).map(({ points, closed, spans, originals }) => ({ points, closed, spans, originals }));
}

