import type { CROP_COMMAND_SHAPES, ROTATE_COMMAND_CORNERS } from '@/lib/automation/recipe/commandValues/canvas';
import type { EditorCommandParameters, EditorCommandRefusalCodeV1 } from '@/lib/automation/recipe/editorCommands';
import { attachHistoryRecordedWitnessV1 } from '@/lib/automation/recipe/historyRecipeMintWitness';
import { MAX_PROJECT_DIMENSION } from '@/lib/dimensions';
import { CANVAS_ANCHOR_FACTORS } from '@/lib/document/canvasFrame';
import type { DocumentGeometryOperation } from '@/lib/document/documentGeometry';
import { turnCanvasOperation, turnedCanvasSize } from '@/lib/document/pastEdgesFrame';
import { fullResolutionBlockReason } from '@/lib/image/fullResolution';
import { gatherNotices, noticesAreGathered } from '@/lib/platform/notifications';
import { dimensionText } from '@/lib/shell/copyFormat';
import type { Document } from '@/model/Document';
import type { CanvasAnchor } from '@/model/EditorValueTypes';
import { commandPublishedForWitness, useEditorStore, type DocumentCommitWitness } from '@/state/editorStore';
import { refreshMaskTokens } from '@/state/maskOrigins';
import { cropOutputRect } from '@/tools/cropOutput';
import { centeredRectForRatio, cropAspectRatioValue } from '@/tools/cropPresets';
import { geometryEditNotReadyMessage } from '@/ui/canvas/geometryEditCopy';

/**
 * Crop to Shape, Crop to Box and Rotate Image by Angle for a program that supplies their values.
 * Every operation ends in `resourceBridge.executeManualDocumentGeometry`, awaiting its promise so
 * the caller receives an honest document-revision receipt after one History step.
 */

export type CropGeometryCommand = 'crop-to-shape' | 'crop-to-box' | 'rotate-by-angle';
type CropShapeValue = (typeof CROP_COMMAND_SHAPES)[number];
type RotateCornersValue = (typeof ROTATE_COMMAND_CORNERS)[number];

class Refusal extends Error {
  constructor(message: string, readonly code: EditorCommandRefusalCodeV1 = 'run-no-op') { super(message); }
}

const px = (value: number) => `${value.toLocaleString('en-US')} px`;
const mostPx = () => Math.min(MAX_PROJECT_DIMENSION, useEditorStore.getState().resourceBridge?.maxTextureSize ?? MAX_PROJECT_DIMENSION);

/** Largest integer rectangle of `shape` inside `size`, positioned at `place` (center by default). */
export function cropToShapeRect(
  size: { readonly width: number; readonly height: number },
  shape: CropShapeValue,
  place: CanvasAnchor = 'center',
): { readonly x: number; readonly y: number; readonly width: number; readonly height: number } | null {
  const ratio = cropAspectRatioValue(shape, size);
  if (ratio === null || !(ratio > 0)) return null;
  const fitted = centeredRectForRatio(ratio, size);
  const width = Math.max(1, Math.min(size.width, Math.round(fitted.w)));
  const height = Math.max(1, Math.min(size.height, Math.round(fitted.h)));
  if (width === size.width && height === size.height) return null;
  const factor = CANVAS_ANCHOR_FACTORS[place];
  const x = Math.max(0, Math.min(size.width - width, Math.round((size.width - width) * factor.x)));
  const y = Math.max(0, Math.min(size.height - height, Math.round((size.height - height) * factor.y)));
  return { x, y, width, height };
}

export function planCropGeometryCommand(
  command: CropGeometryCommand,
  values: EditorCommandParameters,
  document: Pick<Document, 'width' | 'height'>,
  maxPx = mostPx(),
): DocumentGeometryOperation {
  if (command === 'crop-to-shape') {
    const shape = values.shape as CropShapeValue;
    const place = (values.place as CanvasAnchor | undefined) ?? 'center';
    const rect = cropToShapeRect(document, shape, place);
    if (!rect) {
      const label = shape === 'original' ? 'its original shape' : `the ${shape} shape`;
      throw new Refusal(`The photo already has ${label} (${dimensionText(document.width, document.height)}). Nothing was cut.`, 'run-result-unverified');
    }
    return { kind: 'crop', ...rect };
  }

  if (command === 'crop-to-box') {
    const x = values.x as number;
    const y = values.y as number;
    const width = values.width as number;
    const height = values.height as number;
    if (x < 0 || y < 0 || x + width > document.width || y + height > document.height) {
      throw new Refusal(
        `That box (${String(x)}, ${String(y)}, ${String(width)} × ${String(height)} px) leaves the photo, which is ${dimensionText(document.width, document.height)}. Give a box inside 0 to ${String(document.width)} by 0 to ${String(document.height)}.`,
      );
    }
    if (x === 0 && y === 0 && width === document.width && height === document.height) {
      throw new Refusal(`That box covers the whole photo (${dimensionText(document.width, document.height)}). Give a smaller box to crop.`, 'run-result-unverified');
    }
    return { kind: 'crop', x, y, width, height };
  }

  const degrees = values.degrees as number;
  const corners = values.corners as RotateCornersValue;
  const turn = ((degrees % 360) + 360) % 360;
  if (turn === 0 || Math.abs(degrees) < 1e-9) {
    throw new Refusal('An angle of 0° does not turn the photo. Give a non-zero angle from -180 to 180.', 'run-result-unverified');
  }
  if (turn === 90 || turn === 180 || turn === 270 || corners === 'keep') {
    if (corners === 'keep' && turn !== 90 && turn !== 180 && turn !== 270) {
      const size = turnedCanvasSize(document, degrees);
      if (Math.max(size.width, size.height) > maxPx) {
        throw new Refusal(
          `Turning by ${String(degrees)}° would make the canvas ${dimensionText(size.width, size.height)}, above this device’s ${px(maxPx)} limit. Set corners to crop, or make the photo smaller first.`,
        );
      }
    }
    const operation = turnCanvasOperation(document, degrees);
    if (!operation) throw new Refusal('An angle of 0° does not turn the photo. Give a non-zero angle from -180 to 180.', 'run-result-unverified');
    return operation;
  }

  const angle = (turn > 180 ? turn - 360 : turn) * Math.PI / 180;
  const crop = cropOutputRect({ x: 0, y: 0, w: document.width, h: document.height }, document, angle, true);
  if (crop.w < 1 || crop.h < 1) {
    throw new Refusal('Turning by that angle leaves no room inside the photo. Choose a smaller angle or set corners to keep.');
  }
  // `pastEdges: true` identifies whole-image rotation (rotating layer styles and labeling History "Rotate Image")
  // consistently across -180° to 180°, avoiding a 45° split against Crop-tool Straighten.
  return {
    kind: 'crop',
    x: crop.x,
    y: crop.y,
    width: crop.w,
    height: crop.h,
    angle,
    pastEdges: true,
  };
}

/** Runs Crop to Shape, Crop to Box, or Rotate Image by Angle and returns a verified document-revision receipt. */
export async function runCropGeometryCommand(
  command: CropGeometryCommand,
  values: EditorCommandParameters,
): Promise<unknown> {
  const state = useEditorStore.getState();
  const before = state.document;
  const refused = (reason: string, code: EditorCommandRefusalCodeV1) => ({ code, reason, status: 'no-op' }) as const;
  if (!before) return refused('Open a photo first.', 'run-document-missing');
  const waiting = fullResolutionBlockReason(before.id);
  if (waiting) return refused(waiting, 'run-canvas-unavailable');
  const executeGeometry = state.resourceBridge?.executeManualDocumentGeometry;
  if (!executeGeometry) return refused(geometryEditNotReadyMessage, 'run-canvas-unavailable');

  let operation: DocumentGeometryOperation;
  try {
    operation = planCropGeometryCommand(command, values, before);
  } catch (error) {
    if (error instanceof Refusal) return refused(error.message, error.code);
    throw error;
  }

  let said = '';
  const stop = noticesAreGathered() ? () => undefined : gatherNotices((message, tone) => { if (tone !== 'success') said = message; return false; });
  let committed: unknown;
  try {
    committed = await executeGeometry(operation);
  } finally {
    stop();
  }

  const { document: after, resourceBridge } = useEditorStore.getState();
  if (after?.id !== before.id || after.revision <= before.revision) {
    return refused(said || 'Nothing on the photo changed.', 'run-no-op');
  }
  const published = committed && typeof committed === 'object' ? commandPublishedForWitness(committed as DocumentCommitWitness) : null;
  if (published && operation.kind === 'crop' && !operation.pastEdges) {
    attachHistoryRecordedWitnessV1(published, {
      kind: 'crop',
      x: operation.x,
      y: operation.y,
      width: operation.width,
      height: operation.height,
      ...(operation.angle === undefined ? {} : { angle: operation.angle }),
      of: { width: before.width, height: before.height },
    }, before, after);
  }
  refreshMaskTokens(after, resourceBridge);
  return {
    documentRevisionAfter: after.revision,
    documentRevisionBefore: before.revision,
    sideEffect: 'document',
    status: 'applied',
  } as const;
}
