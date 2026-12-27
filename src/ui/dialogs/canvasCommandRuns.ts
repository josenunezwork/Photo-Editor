import type { CANVAS_COMMAND_FILLS, IMAGE_SIZE_COMMAND_PIXELS, TRIM_COMMAND_BASES } from '@/lib/automation/recipe/commandValues/canvas';
import type { EditorCommandParameters, EditorCommandRefusalCodeV1 } from '@/lib/automation/recipe/editorCommands';
import { hexToRgba } from '@/lib/color/color';
import { MAX_PROJECT_DIMENSION, MAX_RGBA8_BUFFER_BYTES } from '@/lib/dimensions';
import { FRAME_SIDES, frameSideChanges } from '@/lib/document/canvasFrame';
import { DEFAULT_DETAIL_CRISPNESS } from '@/lib/document/canvasWindowChoices';
import { type FillBlend, type FillWith } from '@/lib/document/fillAndTrimChoices';
import { scanForTrim, startingTrimBasis, trimResult } from '@/lib/document/trimScan';
import { fullResolutionBlockReason } from '@/lib/image/fullResolution';
import { duplicateLayerNameDraft } from '@/lib/layer/layerNames';
import { multiLayerMergeInputs } from '@/lib/multiLayerMerge';
import { gatherNotices, noticesAreGathered } from '@/lib/platform/notifications';
import { countNoun, dimensionText } from '@/lib/shell/copyFormat';
import { guideAxisLength, guidePositionInBounds } from '@/lib/shell/guides';
import { isLineUpLayerLocked } from '@/lib/shell/lineUpPhotosState';
import { flattenLayerTreeTopDown, type Document } from '@/model/Document';
import type { CanvasAnchor } from '@/model/EditorValueTypes';
import type { GuideOrientation } from '@/model/Guide';
import { activeLayerOf, type Layer } from '@/model/Layer';
import { normalizeLayerOperationIds, useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { addFillLayer, fillCoversPicture } from '@/ui/canvas/hooks/fillKeyColors';
import { TRIM_COPY } from '@/ui/canvas/trimCopy';
import { refusesPixels } from '@/ui/layout/fillAndCut';

import { commitFill, contentAwareRefusal, FILL_COPY, FILL_STEPS, fillTarget, FIXED_FILLS, readFillAlpha } from './fillPaint';
import { NEW_GUIDE_ERROR_COPY } from './newGuideDialogCopy';
import { isEnlarging, sizeWithSide } from './sizeDialogModel';

/**
 * Image Size, Canvas Size, Content-Aware Scale, Trim, New Guide, Fill, Duplicate Layer With Options and Line Up Photos
 * for a program that brings the values: what the window's own button does, without the window. The values are inside
 * their limits already; what does not fit this photo is refused in words that say what to do, never bent.
 */

class Refusal extends Error {
  constructor(message: string, readonly code: EditorCommandRefusalCodeV1 = 'run-no-op') { super(message); }
}
/** Nothing to do here: no failure, and nothing was changed. */
class NothingToDo extends Error {}
const nothingFound = (message: string) => new NothingToDo(message);

type Work = (values: EditorCommandParameters, document: Document, actions: CanvasActions) => unknown | Promise<unknown>;

const px = (value: number) => `${value.toLocaleString('en-US')} px`;
const mostPx = () => Math.min(MAX_PROJECT_DIMENSION, useEditorStore.getState().resourceBridge?.maxTextureSize ?? MAX_PROJECT_DIMENSION);

function newSize(values: EditorCommandParameters, document: Document) {
  const size = { height: values.height as number, width: values.width as number }, most = mostPx();
  if (Math.max(size.width, size.height) > most) throw new Refusal(`This device allows up to ${px(most)} a side. Give a smaller width and height.`);
  if (size.width === document.width && size.height === document.height) {
    throw nothingFound(`The photo is ${dimensionText(size.width, size.height)} already. Give another width or height.`);
  }
  return size;
}

const imageSize: Work = (values, document, actions) => {
  if (values.keepShape) {
    const width = values.width as number, fit = sizeWithSide(document, 'width', width, document.width / document.height, mostPx());
    if (fit.held) throw new Refusal(`With keepShape this photo can be up to ${px(fit.size.width)} wide here. Give a smaller width.`);
    if (values.height !== fit.size.height) {
      throw new Refusal(`With keepShape a width of ${String(width)} goes with a height of ${String(fit.size.height)}. Give that height, or set keepShape to false.`);
    }
  }
  const size = newSize(values, document), pixels = values.pixels as typeof IMAGE_SIZE_COMMAND_PIXELS[number];
  if (pixels === 'detail' && !isEnlarging(document, size)) throw new Refusal('Detail is for a photo that gets larger. Set pixels to smooth.');
  return actions.scaleImage({
    ...size, ...(pixels === 'hard' ? { sampling: 'nearest' as const } : {}), ...(pixels === 'detail' ? { detail: DEFAULT_DETAIL_CRISPNESS / 100 } : {}),
  });
};

/** The color another value asked for. */
function askedColor({ color }: EditorCommandParameters): string {
  if (color === undefined) throw new Refusal('Give the color too, such as #ffffff.');
  return color as string;
}

const canvasSize: Work = async (values, document, actions) => {
  const size = newSize(values, document), anchor = values.anchor as CanvasAnchor;
  const fills = (values.fill as typeof CANVAS_COMMAND_FILLS[number]) === 'color';
  const changes = frameSideChanges(document, size, anchor);
  if (fills && !FRAME_SIDES.some((side) => changes[side] > 0)) {
    throw new Refusal('A smaller canvas has no new space to color. Set fill to transparent.');
  }
  const asked = { height: { px: size.height }, width: { px: size.width } };
  if (fills) {
    const { b, g, r } = hexToRgba(askedColor(values)), rgb = [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)] as const;
    await actions.resizeCanvasWithFill?.({ ...size, anchor, asked: { ...asked, fill: rgb }, color: rgb });
  } else await actions.resizeCanvas({ ...size, anchor, asked });
  // The window leaves the whole new canvas in view too.
  if (useEditorStore.getState().document !== document) actions.fitToWindow();
};

const contentAwareScale: Work = (values, document, actions) => actions.contentAwareScale(newSize(values, document));

const trim: Work = async (values, document, actions) => {
  const sides = { bottom: values.bottom as boolean, left: values.left as boolean, right: values.right as boolean, top: values.top as boolean };
  const margin = values.margin as number, longest = Math.max(document.width, document.height);
  if (!Object.values(sides).includes(true)) throw new Refusal('Set at least one of top, right, bottom and left to true.');
  if (margin > longest) throw new Refusal(`The margin can be up to ${px(longest)} on this photo.`);
  const { signal } = new AbortController();
  const scan = await scanForTrim(document, async (rect) => (
    await actions.readExportPreviewPixels?.({ document, rect, revision: document.revision, scope: 'document', signal })
  )?.data ?? null);
  if (!scan) throw new Refusal('The photo could not be read. Run the command again.', 'run-canvas-unavailable');
  const asked = values.basis as typeof TRIM_COMMAND_BASES[number];
  const result = trimResult(scan, { basis: asked === 'automatic' ? startingTrimBasis(scan) : asked, margin, sides, tolerance: values.tolerance as number });
  if (result.kind !== 'trim') {
    throw nothingFound(result.kind === 'blank' ? `${TRIM_COPY.blank} Give a lower tolerance.` : `${TRIM_COPY.nothing} Give a higher tolerance or another basis.`);
  }
  await actions.trimCanvas?.(result.rect);
  return { trimmedTo: result.rect };
};

const newGuide: Work = (values, document) => {
  const direction = values.direction as GuideOrientation, position = values.position as number;
  if (!guidePositionInBounds(direction, position, document)) {
    throw new Refusal(`${NEW_GUIDE_ERROR_COPY.invalidPosition} A ${direction} guide goes from 0 to ${px(guideAxisLength(direction, document))} here.`);
  }
  if (document.guides.some((guide) => guide.orientation === direction && Math.abs(guide.position - position) < 1e-6)) {
    throw nothingFound(NEW_GUIDE_ERROR_COPY.duplicate);
  }
  const { addGuide, showGuides, toggleGuides } = useEditorStore.getState();
  // An added guide is always seen, as from the window.
  if (addGuide(direction, position) && !showGuides) toggleGuides();
};

const fill: Work = async (values, document, actions) => {
  const { activeEditTarget, backgroundColor, foregroundColor } = useEditorStore.getState();
  let blocked = '';
  if (refusesPixels(activeEditTarget, (message) => { blocked = message; })) {
    throw new Refusal(activeLayerOf(document)?.locked ? `${blocked} Run editor.layer.toggle-layer-lock first.` : blocked);
  }
  const own = fillTarget(), choice = values.with as FillWith, blend = (values.blend ?? 'normal') as FillBlend, opacity = (values.opacity ?? 100) as number;
  const { onNewLayer = false, preserveTransparency = false } = values;
  if (!own?.coverage) throw new Refusal(`${FILL_COPY.misses} Run editor.select.none, or select a part of the layer.`);
  if (choice === 'content-aware') {
    const refusal = contentAwareRefusal(own);
    if (refusal) {
      throw new Refusal(`${refusal}. ${refusal === FILL_COPY.noSelection ? 'editor.select.color-range makes one.'
        : refusal === FILL_COPY.mask ? 'Choose a color for with.' : 'Select a smaller part.'}`);
    }
    if (blend !== 'normal' || opacity !== 100 || onNewLayer || preserveTransparency) {
      throw new Refusal('Content-Aware fills the layer itself, whole: set blend to normal, opacity to 100, onNewLayer and preserveTransparency to false.');
    }
    await actions.contentAwareFill({ unattended: true });
    return;
  }
  if (onNewLayer && preserveTransparency) throw new Refusal(`${FILL_COPY.newLayerKeeps}. Set onNewLayer or preserveTransparency to false.`);
  if (onNewLayer && !fillCoversPicture()) {
    throw new Refusal('A fill goes on a new layer only when it would cover a whole picture. Set onNewLayer to false, or run editor.select.none.');
  }
  if (preserveTransparency && own.target.kind === 'mask') throw new Refusal('A mask has no transparency to keep. Set preserveTransparency to false.');
  const color = { ...FIXED_FILLS, background: backgroundColor, foreground: foregroundColor, color: '' }[choice] || askedColor(values);
  if (onNewLayer) { addFillLayer(color as `#${string}`, FILL_STEPS[choice], { blendMode: blend, opacity: opacity / 100 }); return; }
  const layer = activeLayerOf(document);
  const alpha = preserveTransparency && layer ? await readFillAlpha(layer, new AbortController().signal).catch(() => null) : null;
  if (preserveTransparency && !alpha) throw new Refusal(`${FILL_COPY.unreadable} Set preserveTransparency to false.`);
  assertSameDocument(document);
  try {
    await new Promise<void>((settled) => { commitFill({ blend, color, opacity, preserveTransparency: Boolean(alpha) }, alpha, FILL_STEPS[choice], settled); });
  } catch {
    throw new Refusal(FILL_COPY.failed);
  }
};

/** The layer with this number from the top of the Layers panel, closed groups counted as open; 0 is the chosen one. */
function layerFromTop(document: Document, number: number): Layer {
  const layers = flattenLayerTreeTopDown(document, new Set(document.layers.map((layer) => layer.id)));
  const layer = number === 0 ? activeLayerOf(document) : layers[number - 1];
  if (!layer) throw new Refusal(number === 0 ? 'No layer is chosen. Give its number from the top.' : `This photo has ${countNoun(layers.length, 'layer')}. Give a number from 1 to ${String(layers.length)}.`);
  return layer;
}

const duplicateLayer: Work = (values, document) => {
  const source = layerFromTop(document, values.layer as number);
  const { selectedLayerIds, setActiveLayer, setLayerSelection } = useEditorStore.getState();
  if (source.id !== document.activeLayerId) setActiveLayer(source.id);
  const chosen = useEditorStore.getState();
  chosen.duplicateActiveLayer({ name: duplicateLayerNameDraft(document.layers, source) }, false);
  // A refused copy leaves the choice of layers as it was.
  if (useEditorStore.getState().document === chosen.document && document.activeLayerId) setLayerSelection([...selectedLayerIds], document.activeLayerId);
};

const lineUpPhotos: Work = async (values, document, actions) => {
  const state = useEditorStore.getState();
  const photos = multiLayerMergeInputs(document, normalizeLayerOperationIds(document, state.selectedLayerIds, 'property'));
  if (photos.length * document.width * document.height * 4 > MAX_RGBA8_BUFFER_BYTES) {
    throw new Refusal('These layers are too large to line up all at once. Choose fewer, or make the photo smaller with editor.image.image-size.');
  }
  const [{ chooseDefaultLineUpBaseId }, job, { buildLineUpDocumentPlan }, { createMultiLayerMergeWorkerHost }] = await Promise.all([
    import('@/ui/canvas/line-up-lazy/lineUpBase'), import('@/ui/canvas/line-up-lazy/lineUpPhotosJob'),
    import('@/lib/layer/lineUpDocumentPlan'), import('@/ui/canvas/pixelOps/multiLayerMergeWorkerHost'),
  ]);
  const number = values.still as number, stillId = number === 0 ? chooseDefaultLineUpBaseId(document, photos) : layerFromTop(document, number).id;
  if (!photos.some((photo) => photo.id === stillId)) throw new Refusal('The photo that stays still has to be one of the chosen layers. Set still to 0 or to the number of a chosen one.');
  const host = await createMultiLayerMergeWorkerHost();
  if (!host) throw new Refusal('This browser cannot line up photos in the background.', 'run-canvas-unavailable');
  try {
    const { signal } = new AbortController(), layers: import('@/ui/canvas/line-up-lazy/lineUpPhotosJob').CapturedLayer[] = [], inputs: Uint8ClampedArray[] = [];
    for (const [index, photo] of photos.entries()) {
      // The same revisions the window reads under, so neither takes the other's picture for its own.
      const read = await job.readLayerPixels(document, photo, 2_000_003 + index, signal);
      if (!read) throw new Refusal('The photos could not be read. Run the command again.', 'run-canvas-unavailable');
      layers.push({ id: photo.id, locked: isLineUpLayerLocked(document, photo), name: photo.name, small: job.downsampleRgba(read, 760) });
      inputs.push(read.data);
    }
    const skipIndices = layers.flatMap((layer, index) => (layer.id !== stillId && layer.locked ? [index] : []));
    if (skipIndices.length >= layers.length - 1) throw new Refusal('All the other chosen layers are locked. Run editor.layer.toggle-selected-layer-locks first.');
    const found = await host.runAlign({
      height: document.height, identity: host.nextIdentity(document.id, document.revision), inputs, kind: 'align',
      referenceIndex: layers.findIndex((layer) => layer.id === stillId), skipIndices, width: document.width,
    }, signal);
    if (found.kind !== 'aligned') throw new Refusal('Lining up could not finish. Run the command again.');
    const { failed, homographies, identityIds } = job.sortAlignments(layers, stillId, found.alignments, document.width, document.height);
    if (homographies.size === 0) throw nothingFound('Lined up 0 photos: too little in common. A person can set matching points in the window.');
    const session = { layers, source: document };
    const luts = values.matchColor ? await job.matchColorLutsFor(session, stillId, homographies) : undefined;
    const plan = buildLineUpDocumentPlan({
      baseLayerId: stillId, before: document, cropToShared: values.cropToShared as boolean, homographyByLayerId: homographies,
      layerIds: layers.map((layer) => layer.id), matchColorLuts: luts,
    });
    if (identityIds.size === homographies.size && !plan.croppedInCommit && !luts?.size) throw nothingFound('Lined up 0 photos: they are lined up already.');
    assertSameDocument(document);
    if (await job.commitLineUp(session, plan, actions.fitToWindow)) return { linedUp: plan.movedLayerCount, notLinedUp: failed.length };
  } finally {
    host.dispose();
  }
};

function assertSameDocument(document: Document): void {
  if (useEditorStore.getState().document !== document) throw new Refusal('The photo changed meanwhile. Run the command again.');
}

const RUNS = {
  'canvas-size': canvasSize, 'content-aware-scale': contentAwareScale, 'duplicate-layer': duplicateLayer, fill, 'image-size': imageSize,
  'line-up-photos': lineUpPhotos, 'new-guide': newGuide, trim,
} satisfies Record<string, Work>;
export type CanvasCommandRuns = typeof RUNS;

/** The receipt a program checks: the photo's revision before and after, or why nothing changed. */
export async function runCanvasCommand(command: keyof CanvasCommandRuns, values: EditorCommandParameters, actions: CanvasActions | null): Promise<unknown> {
  const { document } = useEditorStore.getState();
  const refused = (reason: string, code: EditorCommandRefusalCodeV1) => ({ code, reason, status: 'no-op' }) as const;
  if (!document) return refused('Open a photo first.', 'run-document-missing');
  if (!actions) return refused('The photo is not on the screen yet. Run the command again.', 'run-canvas-unavailable');
  const waiting = fullResolutionBlockReason(document.id);
  if (waiting) return refused(waiting, 'run-canvas-unavailable');
  let said = '', facts: unknown;
  // What the app tells a person when it cannot go on (no memory, the photo changed) is the program's reason too; the card still shows.
  const stop = noticesAreGathered() ? () => undefined : gatherNotices((message, tone) => { if (tone !== 'success') said = message; return false; });
  try {
    facts = await RUNS[command](values, document, actions);
  } catch (error) {
    if (error instanceof NothingToDo) return { reason: error.message, status: 'nothing-done' } as const;
    if (error instanceof Refusal) return refused(error.message, error.code);
    throw error;
  } finally {
    stop();
  }
  const after = useEditorStore.getState().document;
  if (after?.id !== document.id || after.revision <= document.revision) return refused(said || 'Nothing on the photo changed.', 'run-no-op');
  const found = 'trimmedTo' in Object(facts) || 'linedUp' in Object(facts) ? facts as object : {};
  return { ...found, documentRevisionAfter: after.revision, documentRevisionBefore: document.revision, sideEffect: 'document', status: 'applied' } as const;
}
