import type { Guide, GuideOrientation } from '@/model/Guide';

import type { GuideBounds } from './guides';

/** An even grid of columns and rows inside a margin, with a gutter between neighbours, all in photo pixels. */
export interface GuideLayout {
  readonly columns: number;
  readonly gutter: number;
  readonly margin: number;
  readonly rows: number;
}

export type GuideLine = Pick<Guide, 'orientation' | 'position'>;

export const GUIDE_LAYOUT_MAX_PARTS = 24;

/** Where one axis is cut, on whole pixels: each part's inner edges, and the margin's two when there is one. Null when nothing fits. */
function axisCuts(length: number, parts: number, { gutter, margin }: GuideLayout): number[] | null {
  const between = parts > 1 ? gutter * (parts - 1) : 0;
  const part = (length - margin * 2 - between) / parts;
  if (!(part >= 1)) return null;
  const cuts = margin > 0 ? [margin, length - margin] : [];
  for (let index = 1; index < parts; index += 1) {
    const end = margin + part * index + gutter * (index - 1);
    cuts.push(end, end + gutter);
  }
  return [...new Set(cuts.map(Math.round))].sort((a, b) => a - b);
}

/** The guides a layout asks for, or null when its margin and gutter leave no room for a part. */
export function guideLayoutLines(size: GuideBounds, layout: GuideLayout): GuideLine[] | null {
  const across = axisCuts(size.width, layout.columns, layout);
  const down = axisCuts(size.height, layout.rows, layout);
  if (!across || !down) return null;
  const line = (orientation: GuideOrientation) => (position: number): GuideLine => ({ orientation, position });
  return [...across.map(line('vertical')), ...down.map(line('horizontal'))];
}

/** The lines no guide already marks, so laying the same grid twice never stacks guides. */
export function newGuideLines(lines: readonly GuideLine[], guides: readonly GuideLine[]): GuideLine[] {
  return lines.filter((line) => !guides.some((guide) => guide.orientation === line.orientation && Math.abs(guide.position - line.position) < 1e-6));
}
