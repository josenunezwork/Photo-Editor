import type { ToolId } from '@/model/toolRegistry';

/** What the canvas needs to know about a tool before any of its own code runs. */
export interface ToolCanvasFacts {
  /** The cursor over the photo with no key held and nothing under the pointer. A brush draws its size ring over the crosshair. */
  readonly cursor: 'cursor-crosshair' | 'cursor-default' | 'cursor-move' | 'cursor-picker-tool' | 'cursor-text' | 'cursor-zoom-tool';
  /** Its drag may start beside the photo and works from where it enters. */
  readonly startsOffPhoto: boolean;
  /** Holding Alt switches to the Color Picker for a click. */
  readonly altPicksColor: boolean;
  /** It writes a layer's pixels, so a Smart Object, a text or shape layer and a locked layer refuse it. */
  readonly changesPixels: boolean;
  /** Its result makes sense on an empty layer over the picture; other pixel tools only change pixels already there. */
  readonly paintsOnEmptyLayer: boolean;
  /** The GPU evaluates its dabs once `Compositor.loadGpuPaint` has fetched the evaluator. */
  readonly gpuDab: boolean;
  /** Its first stroke is prepared on hover: every GPU dab tool, and the stroke tools that stage a backup. */
  readonly warmsStroke: boolean;
  /** A Shift-click paints a straight line from the last stroke's end. */
  readonly drawsStraightLines: boolean;
  /** It only moves the view, so an open crop and an unfinished Pen path stay up under it. */
  readonly onlyMovesView: boolean;
}

const NO_STROKE = { gpuDab: false, warmsStroke: false, drawsStraightLines: false } as const;
const GPU_STROKE = { gpuDab: true, warmsStroke: true, drawsStraightLines: true } as const;
const BACKUP_STROKE = { gpuDab: false, warmsStroke: true, drawsStraightLines: true } as const;
/** The tools that leave a layer's pixels alone. */
const NO_PIXELS = { ...NO_STROKE, startsOffPhoto: false, altPicksColor: false, changesPixels: false, paintsOnEmptyLayer: false } as const;

/** One row per tool: a new tool does not compile until it has one. Families that hints and panels also read stay in `toolRegistry`. */
export const TOOL_CANVAS: Readonly<Record<ToolId, ToolCanvasFacts>> = {
  move: { ...NO_PIXELS, cursor: 'cursor-move', onlyMovesView: false },
  transform: { ...NO_PIXELS, cursor: 'cursor-move', onlyMovesView: false },
  marquee: { ...NO_PIXELS, cursor: 'cursor-default', startsOffPhoto: true, onlyMovesView: false },
  lasso: { ...NO_PIXELS, cursor: 'cursor-default', startsOffPhoto: true, onlyMovesView: false },
  magneticLasso: { ...NO_PIXELS, cursor: 'cursor-default', startsOffPhoto: false, onlyMovesView: false },
  wand: { ...NO_PIXELS, cursor: 'cursor-default', onlyMovesView: false },
  quickSelect: { ...NO_PIXELS, cursor: 'cursor-crosshair', startsOffPhoto: true, onlyMovesView: false },
  crop: { ...NO_PIXELS, cursor: 'cursor-crosshair', onlyMovesView: false },
  brush: { ...GPU_STROKE, cursor: 'cursor-crosshair', startsOffPhoto: true, altPicksColor: true, changesPixels: true, paintsOnEmptyLayer: true, onlyMovesView: false },
  pencil: { ...GPU_STROKE, cursor: 'cursor-crosshair', startsOffPhoto: true, altPicksColor: true, changesPixels: true, paintsOnEmptyLayer: true, onlyMovesView: false },
  eraser: { ...GPU_STROKE, cursor: 'cursor-crosshair', startsOffPhoto: true, altPicksColor: false, changesPixels: true, paintsOnEmptyLayer: false, onlyMovesView: false },
  bucket: { ...NO_STROKE, cursor: 'cursor-crosshair', startsOffPhoto: false, altPicksColor: true, changesPixels: true, paintsOnEmptyLayer: true, onlyMovesView: false },
  gradient: { ...NO_STROKE, cursor: 'cursor-crosshair', startsOffPhoto: true, altPicksColor: true, changesPixels: true, paintsOnEmptyLayer: true, onlyMovesView: false },
  clone: { ...GPU_STROKE, cursor: 'cursor-crosshair', startsOffPhoto: true, altPicksColor: false, changesPixels: true, paintsOnEmptyLayer: true, onlyMovesView: false },
  heal: { ...BACKUP_STROKE, cursor: 'cursor-crosshair', startsOffPhoto: true, altPicksColor: false, changesPixels: true, paintsOnEmptyLayer: true, onlyMovesView: false },
  historyBrush: { ...GPU_STROKE, cursor: 'cursor-crosshair', startsOffPhoto: true, altPicksColor: false, changesPixels: true, paintsOnEmptyLayer: false, onlyMovesView: false },
  dodgeBurn: { ...GPU_STROKE, cursor: 'cursor-crosshair', startsOffPhoto: true, altPicksColor: false, changesPixels: true, paintsOnEmptyLayer: false, onlyMovesView: false },
  sponge: { ...GPU_STROKE, cursor: 'cursor-crosshair', startsOffPhoto: true, altPicksColor: false, changesPixels: true, paintsOnEmptyLayer: false, onlyMovesView: false },
  blurSharpen: { ...GPU_STROKE, cursor: 'cursor-crosshair', startsOffPhoto: true, altPicksColor: false, changesPixels: true, paintsOnEmptyLayer: false, onlyMovesView: false },
  smudge: { ...BACKUP_STROKE, cursor: 'cursor-crosshair', startsOffPhoto: true, altPicksColor: false, changesPixels: true, paintsOnEmptyLayer: false, onlyMovesView: false },
  liquify: { ...NO_STROKE, cursor: 'cursor-crosshair', startsOffPhoto: false, altPicksColor: false, changesPixels: true, paintsOnEmptyLayer: false, onlyMovesView: false },
  text: { ...NO_PIXELS, cursor: 'cursor-text', onlyMovesView: false },
  pen: { ...NO_PIXELS, cursor: 'cursor-crosshair', onlyMovesView: false },
  directSelect: { ...NO_PIXELS, cursor: 'cursor-default', onlyMovesView: false },
  shape: { ...NO_PIXELS, cursor: 'cursor-crosshair', startsOffPhoto: true, onlyMovesView: false },
  picker: { ...NO_PIXELS, cursor: 'cursor-picker-tool', onlyMovesView: false },
  measure: { ...NO_PIXELS, cursor: 'cursor-crosshair', startsOffPhoto: true, onlyMovesView: false },
  zoom: { ...NO_PIXELS, cursor: 'cursor-zoom-tool', onlyMovesView: true },
  hand: { ...NO_PIXELS, cursor: 'cursor-default', onlyMovesView: true },
};
