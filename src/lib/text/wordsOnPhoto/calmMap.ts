import { srgbToLinear } from '@/lib/color/color';
import { oklabOf } from '@/lib/color/oklab';

/** Straight sRGB bytes, rows top down. */
export interface PhotoPixels {
  readonly width: number;
  readonly height: number;
  readonly data: ArrayLike<number>;
}

export interface PhotoBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** Where the photo shows somebody: square planes stretched over the whole photo, 0 to 255. */
export interface PeoplePlanes {
  readonly side: number;
  readonly person: ArrayLike<number>;
  /** Skin, hair and faces, without clothes. */
  readonly living: ArrayLike<number>;
}

/** Subject alpha, face masks and face boxes found by the app's own worker finders. */
export interface PhotoFindings {
  readonly subject?: { readonly width: number; readonly height: number; readonly alpha: ArrayLike<number> } | null;
  readonly person?: { readonly width: number; readonly height: number; readonly alpha: ArrayLike<number> } | null;
  readonly faceMask?: { readonly width: number; readonly height: number; readonly alpha: ArrayLike<number> } | null;
  readonly faces?: readonly PhotoBox[];
}

/** Where words can stand on a photo. Boxes are in the photo's own pixels. */
export interface CalmMap {
  readonly width: number;
  readonly height: number;
  /** The photo reduced: the color of the letters is chosen on it. */
  readonly picture: PhotoPixels;
  readonly columns: number;
  readonly rows: number;
  /** The planes below are sums from the top left corner, so the mean over any box is read at once. */
  readonly closed: Float64Array;
  readonly things: Float64Array;
  readonly busy: Float64Array;
  /** Words and shapes already on the photo; null when there are none. */
  readonly taken: Float64Array | null;
  /** Null until the app has looked for people or faces. */
  readonly people: Float64Array | null;
  readonly living: Float64Array | null;
  readonly faces: Float64Array | null;
  /** True when the photo has a see-through ground (a cut-out). */
  readonly isCutout: boolean;
}

/** Cells along the photo's longer side. */
const GRID = 128;
/** A cell is part of a thing if it is closed off this many times as much as most of the photo, within these limits; a little less makes it one in part. */
const THING = { times: 2.4, least: 0.12, most: 0.34, partFrom: 0.6 };
/** The people model is this sure, 0 to 255, before anybody counts. */
const SOMEBODY = 128;

function sumsOf(plane: ArrayLike<number>, columns: number, rows: number): Float64Array {
  const stride = columns + 1;
  const sums = new Float64Array(stride * (rows + 1));
  for (let y = 0; y < rows; y += 1) {
    let row = 0;
    for (let x = 0; x < columns; x += 1) {
      row += plane[y * columns + x]!;
      sums[(y + 1) * stride + x + 1] = sums[y * stride + x + 1]! + row;
    }
  }
  return sums;
}

/** The mean of a plane over the cells from `left`, `top` up to but not including `right`, `bottom`, read from its sums. */
function meanOver(sums: Float64Array, columns: number, left: number, top: number, right: number, bottom: number): number {
  const stride = columns + 1;
  const sum = sums[bottom * stride + right]! - sums[top * stride + right]! - sums[bottom * stride + left]! + sums[top * stride + left]!;
  return Math.max(0, sum) / ((bottom - top) * (right - left));
}

/** How much the color changes from each cell of the grid to the next, 0 to 1. Color counts for more than light: a shadow is no edge. */
function edgesOf(picture: PhotoPixels, columns: number, rows: number): Float32Array {
  const linear = Float32Array.from({ length: 256 }, (_, value) => srgbToLinear(value / 255));
  const lab = new Float32Array(columns * rows * 3);
  for (let row = 0; row < rows; row += 1) {
    const top = Math.floor(row * picture.height / rows), bottom = Math.max(top + 1, Math.floor((row + 1) * picture.height / rows));
    for (let column = 0; column < columns; column += 1) {
      const left = Math.floor(column * picture.width / columns), right = Math.max(left + 1, Math.floor((column + 1) * picture.width / columns));
      let r = 0, g = 0, b = 0, opaque = 0;
      for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) {
        const at = (y * picture.width + x) * 4;
        if (picture.data[at + 3]! < 128) continue;
        r += linear[picture.data[at]!]!; g += linear[picture.data[at + 1]!]!; b += linear[picture.data[at + 2]!]!;
        opaque += 1;
      }
      const [light, red, yellow] = opaque > 0 ? oklabOf(r / opaque, g / opaque, b / opaque) : [0, 0, 0];
      lab.set([light * 1.1, red * 1.85, yellow * 1.85], (row * columns + column) * 3);
    }
  }
  const gap = (one: number, other: number) => Math.hypot(lab[one * 3]! - lab[other * 3]!, lab[one * 3 + 1]! - lab[other * 3 + 1]!, lab[one * 3 + 2]! - lab[other * 3 + 2]!);
  return Float32Array.from({ length: columns * rows }, (_, cell) => {
    const right = (cell + 1) % columns === 0 ? cell : cell + 1, below = cell + columns < columns * rows ? cell + columns : cell;
    return Math.min(1, (gap(cell, right) + gap(cell, below)) * 3.4);
  });
}

/**
 * For each cell the strongest edge on the easiest way there from the edge of the photo. It is high all over a thing with
 * an outline, however plain the thing is inside, and low on sky, wall, table and ground.
 */
function closedOff(edges: Float32Array, columns: number, rows: number): Float32Array {
  const steps = 64;
  const closed = new Float32Array(columns * rows).fill(-1);
  const waiting = Array.from({ length: steps + 1 }, (): number[] => []);
  const reach = (cell: number, step: number) => {
    if (closed[cell] !== -1) return;
    const next = Math.max(step, Math.round(edges[cell]! * steps));
    closed[cell] = next / steps;
    waiting[next]!.push(cell);
  };
  for (let x = 0; x < columns; x += 1) { reach(x, 0); reach((rows - 1) * columns + x, 0); }
  for (let y = 0; y < rows; y += 1) { reach(y * columns, 0); reach(y * columns + columns - 1, 0); }
  waiting.forEach((cells, step) => {
    // The list grows while it is walked: what can be reached without a stronger edge joins it.
    for (const cell of cells) {
      if (cell % columns > 0) reach(cell - 1, step);
      if (cell % columns < columns - 1) reach(cell + 1, step);
      if (cell >= columns) reach(cell - columns, step);
      if (cell < columns * (rows - 1)) reach(cell + columns, step);
    }
  });
  return closed;
}

/** Where things stand, 0 to 1. Grains of a carpet and the thin line where wall and floor meet are none: a thing is several cells wide. */
function thingsIn(closed: Float32Array, columns: number, rows: number): Float32Array {
  const usual = Float32Array.from(closed).sort()[closed.length >> 1]!;
  const whole = Math.max(THING.least, Math.min(THING.most, usual * THING.times)), none = whole * THING.partFrom;
  const parts = sumsOf(closed.map((value) => Math.max(0, Math.min(1, (value - none) / (whole - none)))), columns, rows);
  return closed.map((_, cell) => {
    const x = cell % columns, y = (cell - x) / columns;
    return Math.max(0, meanOver(parts, columns, Math.max(0, x - 1), Math.max(0, y - 1), Math.min(columns, x + 2), Math.min(rows, y + 2)) * 1.5 - 0.5);
  });
}

/** Share of opaque pixels in each grid cell, and whether the picture has a see-through ground. */
function opacityOf(picture: PhotoPixels, columns: number, rows: number): { readonly opaque: Float32Array; readonly isCutout: boolean; readonly opaqueShare: number; readonly transparentCells: number } {
  const opaque = new Float32Array(columns * rows);
  let transparentCells = 0;
  for (let row = 0; row < rows; row += 1) {
    const top = Math.floor(row * picture.height / rows), bottom = Math.max(top + 1, Math.floor((row + 1) * picture.height / rows));
    for (let column = 0; column < columns; column += 1) {
      const left = Math.floor(column * picture.width / columns), right = Math.max(left + 1, Math.floor((column + 1) * picture.width / columns));
      let solid = 0, total = 0;
      for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) {
        total += 1;
        if (picture.data[(y * picture.width + x) * 4 + 3]! >= 128) solid += 1;
      }
      const share = total > 0 ? solid / total : 0;
      opaque[row * columns + column] = share;
      if (share < 0.5) transparentCells += 1;
    }
  }
  const totalCells = columns * rows;
  return { opaque, transparentCells, opaqueShare: 1 - transparentCells / totalCells, isCutout: transparentCells >= totalCells * 0.25 };
}

/**
 * Reads a small picture of the photo. `taken` are words and shapes already on it, which count as things to keep clear of.
 * Who and what is on the photo comes next, from {@link withFindings} or {@link withPeople}.
 */
export function readCalmMap(picture: PhotoPixels, { height, width }: { readonly width: number; readonly height: number }, taken: readonly PhotoBox[] = []): CalmMap {
  const scale = GRID / Math.max(picture.width, picture.height);
  const columns = Math.max(8, Math.round(picture.width * scale));
  const rows = Math.max(8, Math.round(picture.height * scale));
  const { opaque, isCutout, opaqueShare, transparentCells } = opacityOf(picture, columns, rows);
  const edges = edgesOf(picture, columns, rows);
  const closed = closedOff(edges, columns, rows);
  const things = thingsIn(closed, columns, rows);
  if (isCutout && opaqueShare <= 0.65) {
    // On a cut-out, every opaque pixel is part of the thing; see-through ground is calm.
    for (let cell = 0; cell < things.length; cell += 1) things[cell] = opaque[cell]! >= 0.15 ? 1 : 0;
  } else if (transparentCells > 0) {
    // A bordered or rotated photo keeps calm regions inside its opaque area while transparent margins stay calm.
    for (let cell = 0; cell < things.length; cell += 1) if (opaque[cell]! < 0.5) things[cell] = 0;
  }
  let takenCells: Float32Array | null = null;
  for (const box of taken) {
    // Something as large as the photo is its background, not a place to avoid.
    if (box.w * box.h >= width * height * 0.65) continue;
    takenCells ??= new Float32Array(columns * rows);
    const { bottom, left, right, top } = cellsUnder({ columns, height, rows, width }, box, 0);
    for (let y = top; y < bottom; y += 1) {
      things.fill(1, y * columns + left, y * columns + right);
      takenCells.fill(1, y * columns + left, y * columns + right);
    }
  }
  return {
    width, height, picture, columns, rows, isCutout,
    closed: sumsOf(closed, columns, rows), things: sumsOf(things, columns, rows), busy: sumsOf(edges, columns, rows),
    taken: takenCells ? sumsOf(takenCells, columns, rows) : null, people: null, living: null, faces: null,
  };
}

function sampleAlphaToGrid(source: { readonly width: number; readonly height: number; readonly alpha: ArrayLike<number> }, columns: number, rows: number, threshold = SOMEBODY): Float32Array {
  const cells = new Float32Array(columns * rows);
  for (let y = 0; y < rows; y += 1) for (let x = 0; x < columns; x += 1) {
    const sx = Math.min(source.width - 1, Math.floor((x + 0.5) * source.width / columns));
    const sy = Math.min(source.height - 1, Math.floor((y + 0.5) * source.height / rows));
    cells[y * columns + x] = source.alpha[sy * source.width + sx]! >= threshold ? 1 : 0;
  }
  return cells;
}

/** The same map once the app's worker finders have located the main thing, people and faces. */
export function withFindings(map: CalmMap, { faceMask, faces, person, subject }: PhotoFindings): CalmMap {
  let thingsSums = map.things;
  if (subject && subject.width > 0 && subject.height > 0) {
    const subjectCells = sampleAlphaToGrid(subject, map.columns, map.rows);
    const merged = new Float32Array(map.columns * map.rows);
    const stride = map.columns + 1;
    for (let y = 0; y < map.rows; y += 1) for (let x = 0; x < map.columns; x += 1) {
      const prev = map.things[(y + 1) * stride + x + 1]! - map.things[y * stride + x + 1]! - map.things[(y + 1) * stride + x]! + map.things[y * stride + x]!;
      merged[y * map.columns + x] = Math.max(prev, subjectCells[y * map.columns + x]!);
    }
    thingsSums = sumsOf(merged, map.columns, map.rows);
  }
  let faceSums = map.faces;
  const hasFaceMask = Boolean(faceMask && faceMask.width > 0 && faceMask.height > 0);
  const hasFaceBoxes = Boolean(faces && faces.length > 0);
  if (hasFaceMask || hasFaceBoxes) {
    const faceCells = hasFaceMask ? sampleAlphaToGrid(faceMask!, map.columns, map.rows, 90) : new Float32Array(map.columns * map.rows);
    if (faces) {
      for (const box of faces) {
        const { bottom, left, right, top } = cellsUnder(map, box, 0);
        for (let y = top; y < bottom; y += 1) faceCells.fill(1, y * map.columns + left, y * map.columns + right);
      }
    }
    faceSums = sumsOf(faceCells, map.columns, map.rows);
  }
  const peopleSums = person && person.width > 0 && person.height > 0
    ? sumsOf(sampleAlphaToGrid(person, map.columns, map.rows), map.columns, map.rows)
    : map.people;
  return { ...map, things: thingsSums, faces: faceSums, people: peopleSums };
}

/** The same map once the app has looked for people. */
export function withPeople(map: CalmMap, { living, person, side }: PeoplePlanes): CalmMap {
  const onGrid = (plane: ArrayLike<number>) => {
    const cells = new Float32Array(map.columns * map.rows);
    for (let y = 0; y < map.rows; y += 1) for (let x = 0; x < map.columns; x += 1) {
      const sure = plane[Math.floor((y + 0.5) * side / map.rows) * side + Math.floor((x + 0.5) * side / map.columns)]!;
      cells[y * map.columns + x] = sure >= SOMEBODY ? 1 : 0;
    }
    return sumsOf(cells, map.columns, map.rows);
  };
  return { ...map, people: onGrid(person), living: onGrid(living) };
}

function cellsUnder(map: Pick<CalmMap, 'columns' | 'height' | 'rows' | 'width'>, box: PhotoBox, air: number) {
  const across = map.columns / map.width, down = map.rows / map.height;
  const left = Math.max(0, Math.min(map.columns - 1, Math.floor((box.x - air) * across)));
  const top = Math.max(0, Math.min(map.rows - 1, Math.floor((box.y - air) * down)));
  return {
    left, top,
    right: Math.max(left + 1, Math.min(map.columns, Math.ceil((box.x + box.w + air) * across))),
    bottom: Math.max(top + 1, Math.min(map.rows, Math.ceil((box.y + box.h + air) * down))),
  };
}

/** Letters on the photo: a box for each of their lines, and whether they are small. */
export interface Letters { readonly lines: readonly PhotoBox[]; readonly isSmall: boolean }

/** Room round the letters that counts as theirs, as a share of the photo's short side; more of it where somebody is near. */
const AIR = 0.014, AIR_TO_PEOPLE = 0.045, AIR_TO_FACES = 0.055;

/** How much these letters touch a face or somebody's skin/hair, 0 when clear. */
export function faceOverlap(map: CalmMap, letters: readonly Letters[]): number {
  if (!map.faces && !map.living) return 0;
  const short = Math.min(map.width, map.height);
  let worst = 0;
  for (const { lines } of letters) for (const line of lines) {
    const stretches = Math.max(1, Math.min(20, Math.round(line.w / Math.max(line.h, short * 0.08))));
    for (let index = 0; index < stretches; index += 1) {
      const stretch = { ...line, x: line.x + line.w * index / stretches, w: line.w / stretches };
      if (map.faces) {
        const { bottom, left, right, top } = cellsUnder(map, stretch, short * AIR_TO_FACES);
        worst = Math.max(worst, meanOver(map.faces, map.columns, left, top, right, bottom));
      }
      if (map.living) {
        const { bottom, left, right, top } = cellsUnder(map, stretch, short * AIR_TO_PEOPLE);
        worst = Math.max(worst, meanOver(map.living, map.columns, left, top, right, bottom));
      }
    }
  }
  return worst;
}

/** How much these letters touch a main subject, person, or existing text, 0 when clear. */
export function subjectOverlap(map: CalmMap, letters: readonly Letters[]): number {
  const short = Math.min(map.width, map.height);
  let worst = 0;
  for (const { lines } of letters) for (const line of lines) {
    const stretches = Math.max(1, Math.min(20, Math.round(line.w / Math.max(line.h, short * 0.08))));
    for (let index = 0; index < stretches; index += 1) {
      const stretch = { ...line, x: line.x + line.w * index / stretches, w: line.w / stretches };
      const here = cellsUnder(map, stretch, short * AIR);
      worst = Math.max(worst, meanOver(map.things, map.columns, here.left, here.top, here.right, here.bottom));
      if (map.taken) worst = Math.max(worst, meanOver(map.taken, map.columns, here.left, here.top, here.right, here.bottom));
      if (map.people) {
        const near = cellsUnder(map, stretch, short * AIR_TO_PEOPLE);
        worst = Math.max(worst, meanOver(map.people, map.columns, near.left, near.top, near.right, near.bottom));
      }
    }
  }
  return worst;
}

/**
 * What it costs to set these letters there: next to nothing on calm ground, high on a thing or existing text, decisive on
 * a face or somebody. For those the worst stretch of a line counts, and touching costs already a good part: a head under
 * one word of a long title spoils it all. Small letters suffer more from a restless ground than large ones.
 */
export function groundCost(map: CalmMap, letters: readonly Letters[]): number {
  const short = Math.min(map.width, map.height);
  const meanIn = (box: PhotoBox, air: number) => {
    const { bottom, left, right, top } = cellsUnder(map, box, short * air);
    return (sums: Float64Array | null) => (sums ? meanOver(sums, map.columns, left, top, right, bottom) : 0);
  };
  let worst = 0, rest = 0, count = 0;
  for (const { isSmall, lines } of letters) for (const line of lines) {
    const stretches = Math.max(1, Math.min(20, Math.round(line.w / Math.max(line.h, short * 0.08))));
    for (let index = 0; index < stretches; index += 1) {
      const stretch = { ...line, x: line.x + line.w * index / stretches, w: line.w / stretches };
      const near = meanIn(stretch, AIR_TO_PEOPLE);
      const nearFace = meanIn(stretch, AIR_TO_FACES);
      const here = meanIn(stretch, AIR);
      worst = Math.max(
        worst,
        Math.sqrt(here(map.things)) * 2.1
          + Math.sqrt(here(map.taken)) * 3.2
          + Math.sqrt(near(map.people)) * 1.4
          + Math.sqrt(near(map.living)) * 2.8
          + Math.sqrt(nearFace(map.faces)) * 4.5,
      );
    }
    const mean = meanIn(line, AIR);
    rest += mean(map.closed) * 1.4 + mean(map.busy) * (isSmall ? 2.4 : 1.3);
    count += 1;
  }
  return worst + rest / Math.max(1, count);
}
