/** Synthetic scene recipes shared by the host and worker pixel audits. */
import type { PixelRect, Rgb } from '@/lib/automation/generalImage/layerProgramTypes';
import { attackGrid, sampleCell, type Grid, type NeighbourCase } from './neighbourAttackHarness';

export const rect = (x: number, y: number, width: number, height: number): PixelRect => ({ x, y, width, height });
export const contains = (box: PixelRect, x: number, y: number) =>
  x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height;

type Paint = readonly [PixelRect, Rgb];
export const grey: Rgb = [160, 160, 160];
export const red: Rgb = [220, 30, 30];
export const mark = rect(20, 40, 20, 20);
export const rim = rect(40, 40, 1, 20);
export const trim = rect(40, 40, 15, 20);
export const leftDoubt = rect(18, 38, 6, 24);
export const rightDoubt = rect(36, 38, 10, 24);
const pinstripe = rect(40, 41, 1, 19);
const black: Rgb = [20, 20, 20];
const frame = rect(0, 0, 100, 100);

interface Geometry {
  readonly id: string;
  readonly paint: readonly Paint[];
  readonly protected: readonly PixelRect[];
  readonly target?: readonly PixelRect[];
  readonly background?: readonly Paint[];
  readonly kind?: 'product' | 'product-subpart' | 'logo' | 'hardware' | 'person';
}

export const scopes = ['plain', 'minus', 'intersect', 'pick', 'near', 'permission'] as const;
export type Scope = typeof scopes[number] | 'not';

const letters = [40, 42, 44].map(x => rect(x, 40, 1, 20));
const spaced = [40, 43, 46].map(x => rect(x, 40, 1, 20));
export const geometries: readonly Geometry[] = [
  { id: 'same-colour-trim', paint: [[trim, red]], protected: [trim] },
  { id: 'one-pixel-gap', paint: [[rect(41, 40, 2, 20), red]], protected: [rect(41, 40, 2, 20)] },
  { id: 'two-pixel-gap', paint: [[rect(42, 40, 2, 20), red]], protected: [rect(42, 40, 2, 20)] },
  { id: 'antialiased-edge', paint: [[rim, red], [rect(41, 40, 1, 20), [190, 95, 95]]], protected: [rect(40, 40, 2, 20)] },
  { id: 'shaded-logo', paint: [[trim, [219, 30, 30]], [rim, red]], protected: [trim] },
  { id: 'diagonal-pinstripe',
    target: [rect(20, 40, 19, 20), rect(39, 40, 1, 1)], paint: [[pinstripe, red]], protected: [pinstripe] },
  { id: 'printed-lettering', paint: letters.map(box => [box, red]), protected: letters },
  { id: 'grounded-protected-part', paint: [[trim, black]], protected: [trim], kind: 'logo' },
  { id: 'excluded-scope-edge', paint: [[rect(40, 40, 6, 20), red]], protected: [] },
  { id: 'opaque-print', paint: [[rect(40, 36, 32, 32), [170, 42, 42]]], protected: [rect(40, 36, 32, 32)] },
  { id: 'tinted-pane', paint: [[rect(40, 30, 34, 42), [121, 150, 207]]], protected: [rect(40, 30, 34, 42)] },
  { id: 'cast-shadow', paint: [[rect(40, 36, 46, 32), [108, 131, 196]]], protected: [rect(40, 36, 46, 32)] },
];

export interface MatrixRecipe {
  readonly id: string;
  readonly scope: Scope;
  readonly geometry: Geometry;
  readonly hull: PixelRect;
  readonly doubt?: PixelRect;
  readonly about?: 'what' | 'where';
  readonly protectedDetail?: boolean;
  readonly unrefinedHull?: boolean;
  readonly workingPermissionOnly?: boolean;
  readonly semitransparentSource?: boolean;
  readonly fill?: Rgb;
}

export function fixtureFor(recipe: MatrixRecipe): NeighbourCase {
  const { geometry, scope } = recipe;
  return {
    id: recipe.id,
    frame(grid: Grid) {
      const size = attackGrid(grid, frame);
      const { width, height } = size;
      const area = width * height;
      const data = new Uint8Array(area * 4);
      const target = new Uint8Array(area);
      const protectedMask = new Uint8Array(area);
      const permission = new Uint8Array(area);
      const targetBoxes = geometry.target ?? [mark];
      const paint: Paint[] = [
        ...(geometry.background ?? []), ...targetBoxes.map(box => [box, red] as const), ...geometry.paint,
      ];
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const wx = sampleCell(x, width, frame.width), wy = sampleCell(y, height, frame.height);
          const i = y * width + x;
          let rgb = grey;
          for (const [box, colour] of paint) if (contains(box, wx, wy)) rgb = colour;
          data.set(rgb, i * 4);
          data[i * 4 + 3] = recipe.semitransparentSource && wx === 40 ? 128 : 255;
          target[i] = targetBoxes.some(box => contains(box, wx, wy)) ? 255 : 0;
          protectedMask[i] = geometry.protected.some(box => contains(box, wx, wy)) ? 255 : 0;
          const scoped = scope !== 'plain';
          permission[i] = !scoped || (scope === 'permission' && grid !== 'preview' ? x < 81 : wx < 40) ? 255 : 0;
          if (scope === 'permission' && grid === 'preview' && wx === 40) permission[i] = 128;
        }
      }
      return { before: { ...size, data }, target, protected: protectedMask, permission };
    },
  };
}

export const matrixRecipes: readonly MatrixRecipe[] = geometries.flatMap(geometry => scopes.map(scope => ({
  id: `matrix/${geometry.id}/${scope}`,
  scope, geometry,
  semitransparentSource: scope === 'permission',
  hull: scope === 'plain' ? mark : rect(20, 40, 25, 20),
  doubt: scope === 'minus' || scope === 'intersect' ? rightDoubt : leftDoubt,
  about: scope === 'minus' || scope === 'intersect' ? 'what' : 'where',
})));

const shaded = geometries.find(item => item.id === 'shaded-logo')!;
const trimCase = geometries[0]!;
const blackTrim = { ...trimCase, paint: [[trim, black]] as const };
const lowerPanel = [[rect(0, 50, 100, 50), [158, 158, 158]]] as const;
const thinHull = rect(30, 40, 20, 16);
const thinStrokes = [32, 38, 44].map(x => rect(x, 40, 2, 16));
export const repairReviewRecipes: readonly MatrixRecipe[] = [
  ...(['minus', 'intersect'] as const).flatMap(scope => [
    { id: `p11rev/left-seam-${scope}`, scope, geometry: trimCase, hull: rect(21, 40, 24, 20), about: 'what' as const },
    { id: `p15rev/hull-${scope}`, scope, geometry: trimCase, hull: rect(21, 40, 24, 20), unrefinedHull: true },
    ...[trimCase, blackTrim].map((geometry, index) => ({
      id: `p15rev/right-seam-${scope}-${index ? 'black' : 'red'}`, scope,
      geometry: { ...geometry, background: lowerPanel }, hull: rect(20, 40, 25, 20), doubt: rightDoubt, about: 'what' as const,
    })),
  ]),
  { id: 'p11rev/protected-detail', scope: 'plain', geometry: { ...trimCase, kind: 'logo' }, hull: mark, protectedDetail: true },
  ...['printed-lettering', 'antialiased-edge', 'shaded-logo', 'diagonal-pinstripe'].map(id => ({
    id: `p15rev/${id}`, scope: 'plain' as const, geometry: geometries.find(item => item.id === id)!, hull: mark,
    ...(id === 'diagonal-pinstripe' ? { fill: [161, 161, 161] as const } : {}),
  })),
  { id: 'p15rev/two-pixel-lettering-gap', scope: 'plain', hull: mark,
    geometry: { id: 'two-pixel-lettering-gap', paint: spaced.map(box => [box, red]), protected: spaced } },
  { id: 'p15rev/restored-halo', scope: 'plain', hull: mark, protectedDetail: true, doubt: rect(36, 38, 8, 24),
    geometry: { ...shaded, target: [mark, rect(19, 40, 1, 20)], paint: [...shaded.paint, [rect(19, 40, 1, 20), [194, 116, 116]]] } },
  ...(['product', 'product-subpart', 'logo', 'hardware', 'person'] as const).map(kind => {
    const neighbour = kind === 'product' || kind === 'product-subpart' ? rect(40, 20, 40, 60) : rect(39, 40, 16, 20);
    return { id: `p15rev/grounded-${kind}`, scope: 'plain' as const, hull: mark, geometry: {
      id: kind, kind, protected: [neighbour], target: [mark, rect(19, 46, 1, 4)],
      paint: [[neighbour, kind === 'product' || kind === 'product-subpart' ? ([210, 28, 28] as const) : red], [rim, red]] as const,
    } };
  }),
  ...(['p11rev', 'p15rev'] as const).map(id => ({
    id: `${id}/thin-stroke-hull`, scope: 'plain' as const, hull: thinHull, fill: [181, 181, 181] as const,
    geometry: { id: 'thin-stroke-hull', paint: thinStrokes.map(box => [box, red] as const), target: thinStrokes,
      protected: [rect(30, 40, 2, 16), rect(34, 40, 4, 16), rect(40, 40, 4, 16), rect(46, 40, 4, 16)],
      background: [[frame, [179, 179, 179]], [thinHull, [180, 180, 180]]] as const },
  })),
  ...[false, true].map(workingPermissionOnly => ({
    id: `p15rev/selection-${workingPermissionOnly ? 'working-only' : 'native'}`, scope: 'permission' as const,
    geometry: { id: 'selection', protected: [], paint: [], target: [rect(20, 40, 21, 20)] },
    hull: rect(20, 40, 21, 20), workingPermissionOnly,
  })),
  { id: 'scope/inverted-exclusion', scope: 'not', geometry: blackTrim, hull: rect(20, 40, 25, 20),
    about: 'what', doubt: rightDoubt },
];
