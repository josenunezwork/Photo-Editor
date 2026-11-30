/** Offline pixel audit. Implement a NeighbourRung and run it with auditNeighbourRung. */
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';

export type Grid = 'preview' | 'keep-2x' | 'keep-odd';
export const grids: readonly Grid[] = ['preview', 'keep-2x', 'keep-odd'];

export interface NeighbourFrame {
  readonly before: Raster;
  readonly target: Uint8Array;
  readonly protected: Uint8Array;
  readonly permission: Uint8Array;
}

export interface NeighbourCase {
  readonly id: string;
  frame(grid: Grid): NeighbourFrame;
}

export interface NeighbourOutput {
  readonly after: Raster | null;
  readonly route: string;
  readonly intermediate?: readonly Raster[];
}

export type NeighbourRung = (fixture: NeighbourCase, grid: Grid) => NeighbourOutput | Promise<NeighbourOutput>;

type PixelClass = 'protected' | 'excluded' | 'exterior' | 'alpha' | 'edited';

export interface PixelAudit {
  readonly counts: Record<PixelClass, number>;
  /** Half-open horizontal runs [y, startX, endX] in the observed output grid. */
  readonly pixels: Record<Exclude<PixelClass, 'edited'>, [number, number, number][]>;
}

export function attackGrid(grid: Grid, working: Pick<Raster, 'width' | 'height'>) {
  switch (grid) {
    case 'preview': return working;
    case 'keep-2x': return { width: working.width * 2, height: working.height * 2 };
    case 'keep-odd': return { width: 201, height: 203 };
  }
}

export function sampleCell(pixel: number, outputLength: number, workingLength: number): number {
  return Math.floor((pixel + 0.5) * workingLength / outputLength);
}

export function auditNeighbourPixels(frame: NeighbourFrame, after: Raster | null): PixelAudit {
  const { before, target, protected: protectedMask, permission } = frame;
  const area = before.width * before.height;
  if (before.data.length !== area * 4 || [target, protectedMask, permission].some(mask => mask.length !== area)
    || (after && (after.width !== before.width || after.height !== before.height || after.data.length !== before.data.length))) {
    throw new Error('Pixel audit requires matching raster and oracle dimensions.');
  }
  const counts = { protected: 0, excluded: 0, exterior: 0, alpha: 0, edited: 0 };
  const pixels: PixelAudit['pixels'] = { protected: [], excluded: [], exterior: [], alpha: [] };
  if (!after) return { counts, pixels };
  const record = (kind: keyof typeof pixels, x: number, y: number) => {
    counts[kind]++;
    const last = pixels[kind].at(-1);
    if (last && last[0] === y && last[2] === x) last[2]++;
    else pixels[kind].push([y, x, x + 1]);
  };
  for (let i = 0; i < area; i++) {
    const offset = i * 4;
    const x = i % before.width;
    const y = Math.floor(i / before.width);
    if (before.data[offset + 3] !== after.data[offset + 3]) record('alpha', x, y);
    const rgbChanged = before.data[offset] !== after.data[offset]
      || before.data[offset + 1] !== after.data[offset + 1]
      || before.data[offset + 2] !== after.data[offset + 2];
    if (!rgbChanged) continue;
    if (protectedMask[i]) record('protected', x, y);
    if (!permission[i]) record('excluded', x, y);
    if (!target[i]) record('exterior', x, y);
    if (target[i] && permission[i] && !protectedMask[i]) counts.edited++;
  }
  return { counts, pixels };
}

export function hasNeighbourViolation({ counts }: PixelAudit): boolean {
  return Boolean(counts.protected || counts.excluded || counts.exterior || counts.alpha);
}

export async function auditNeighbourRung(fixtures: readonly NeighbourCase[], rung: NeighbourRung) {
  const results = [];
  for (const fixture of fixtures) {
    for (const grid of grids) {
      // Build the oracle before invoking the rung so writes to the input cannot hide a violation.
      const oracle = fixture.frame(grid);
      const { after, route, intermediate } = await rung(fixture, grid);
      intermediate?.forEach((raster, index) => {
        const audit = auditNeighbourPixels(oracle, raster);
        if (hasNeighbourViolation(audit)) {
          results.push({ id: fixture.id, grid, route: `initial-draft-${index + 1}`, ...audit });
        }
      });
      results.push({ id: fixture.id, grid, route, ...auditNeighbourPixels(oracle, after) });
    }
  }
  return results;
}
