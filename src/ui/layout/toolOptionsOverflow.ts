/**
 * Which option groups leave the tool options bar, and in what order, when the
 * bar is too narrow to show them all.
 *
 * One list per family of option groups, ordered by how rarely a person changes
 * the group while working: the first entry leaves first. A group that is in no
 * list never leaves the bar (Brush size, the brush tip, the type size, the
 * Clone source toggle, every pill that says why a tool cannot act). Groups
 * that leave go, whole and in bar order, into one **More** popover at the end
 * of the bar; they come back, last out first in, as soon as they fit again.
 * A group that holds focus never leaves: the control a person is using stays put.
 *
 * Group ids are unique across the lists, so the family a tool uses is simply
 * the set of its groups that are rendered: no per-tool table is needed, and a
 * new tool whose groups are listed here overflows by the same rule.
 */
export const TOOL_OPTIONS_OVERFLOW_ORDER = {
  /** Brush, Pencil, Eraser, Clone, Healing, Dodge/Burn, Sponge, Blur/Sharpen, Smudge. */
  paint: [
    'paint-guide',
    'paint-pressure',
    'paint-source-guide',
    'paint-smoothing',
    'paint-spacing',
    'paint-tip-angle',
    'paint-symmetry',
    'paint-retouch-layer',
    'paint-blend-mode',
    'paint-flow',
    'paint-sample-source',
    'paint-source-alignment',
    'paint-opacity',
    'paint-steady',
    'paint-hardness',
  ],
  text: [
    'text-guide',
    'text-placeholder',
    'text-tracking',
    'text-line-height',
    'text-bend',
    'text-alignment',
    'text-weight',
    'text-readable',
    'text-emphasis',
    'text-style-preset',
    'text-font',
    'text-color',
  ],
  /** Marquee, Lasso, Magnetic Lasso, Magic Wand and Quick Selection. */
  selection: [
    'selection-guide',
    'wand-guide',
    'wand-preview',
    'wand-edge',
    'wand-feather',
    'wand-sample-source',
    'wand-connectivity',
    'wand-contiguous',
    'wand-criterion',
    'quick-select-sample-source',
    'selection-feather',
    'selection-steady',
    'magnetic-edge-source',
    'selection-subject',
    'marquee-exact',
  ],
  /** Bucket Fill and Gradient. */
  fill: [
    'bucket-guide',
    'bucket-edge',
    'bucket-sample-source',
    'bucket-connectivity',
    'bucket-contiguous',
    'bucket-criterion',
    'gradient-dither',
    'gradient-reverse',
    'gradient-blend-space',
  ],
  /** Shape and Pen. */
  vector: ['vector-guide'],
  picker: ['picker-guide', 'picker-sample-size'],
  move: ['move-distribute', 'move-size', 'move-align'],
} as const satisfies Record<string, readonly string[]>;

export type ToolOptionsGroupId =
  (typeof TOOL_OPTIONS_OVERFLOW_ORDER)[keyof typeof TOOL_OPTIONS_OVERFLOW_ORDER][number];

const LEAVE_ORDER: readonly ToolOptionsGroupId[] = Object.values(TOOL_OPTIONS_OVERFLOW_ORDER).flat();

/** The rendered groups that may leave, first-to-leave first. */
export function movableOptionGroups(rendered: ReadonlySet<ToolOptionsGroupId>): ToolOptionsGroupId[] {
  return LEAVE_ORDER.filter((id) => rendered.has(id));
}

export interface OptionsOverflowMeasure {
  /** Width the bar gives its controls, excluding the More button. */
  available: number;
  /** Natural width of the controls still in the bar. */
  needed: number;
  /** Gap between two groups in the bar. */
  gap: number;
  /** Width the More button and its gap take while it is shown. */
  moreWidth: number;
  /** Last measured width of a group, while it was in the bar. */
  widthOf: (id: ToolOptionsGroupId) => number | undefined;
  /** A group a person is using (it holds focus) stays where it is. */
  isPinned: (id: ToolOptionsGroupId) => boolean;
}

/**
 * The groups in More after one step, given the groups in More now (in the
 * order they left). One step at a time: the caller re-measures after each
 * step, so a group's real width, not an estimate, decides the next one. A
 * group that left stays listed only while it is still rendered.
 */
export function nextOverflow(
  movable: readonly ToolOptionsGroupId[],
  overflowed: readonly ToolOptionsGroupId[],
  measure: OptionsOverflowMeasure,
): readonly ToolOptionsGroupId[] {
  const current = overflowed.filter((id) => movable.includes(id));

  if (measure.needed > measure.available + 1) {
    const leaving = movable.find((id) => !current.includes(id) && !measure.isPinned(id));
    return leaving ? [...current, leaving] : current;
  }

  const returning = current.at(-1);
  const width = returning === undefined ? undefined : measure.widthOf(returning);

  if (width === undefined) {
    return current;
  }

  // The last group back also takes the More button away.
  const freed = current.length === 1 ? measure.moreWidth : 0;
  return measure.needed + measure.gap + width <= measure.available + freed ? current.slice(0, -1) : current;
}
