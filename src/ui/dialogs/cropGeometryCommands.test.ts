import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { EDITOR_COMMAND_PARAMETERS_V1 } from '@/lib/automation/recipe/editorCommandExecution';
import { parseEditorCommandParameters } from '@/lib/automation/recipe/editorCommandParameters';
import { historyRecordedWitnessV1, readHistoryRecordedPayloadV1 } from '@/lib/automation/recipe/historyRecipeMintWitness';
import { CROP_PREVIEW_AUTOMATION_NOTE, STRAIGHTEN_PREVIEW_AUTOMATION_NOTE, cropPresetCommands } from '@/lib/command/cropPresetCommands';
import type { DocumentGeometryOperation } from '@/lib/document/documentGeometry';
import { planDocumentGeometry } from '@/lib/document/documentGeometry';
import { createDocument } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import { geometryEditHistoryLabel } from '@/ui/canvas/geometryEditResultCopy';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { openCropFrameForPerson } from '@/ui/layout/menuBar/cropGeometryCommand';

import { cropToShapeRect, planCropGeometryCommand, runCropGeometryCommand, type CropGeometryCommand } from './cropGeometryCommands';

const initialState = useEditorStore.getState();
const store = () => useEditorStore.getState();
const executed: Array<{ operation: DocumentGeometryOperation; historyLabel?: string }> = [];

const executeManualDocumentGeometry = vi.fn(async (operation: DocumentGeometryOperation, _afterTransform?: unknown, historyLabel?: string) => {
  executed.push({ operation, historyLabel });
  // Simulate the real async geometry transaction so any caller that drops the promise fails verification.
  await Promise.resolve();
  const before = store().document!;
  const planned = planDocumentGeometry(before, operation);
  if (planned.kind !== 'planned') return undefined;
  const after = { ...planned.after, revision: before.revision + 1 };
  const label = historyLabel ?? geometryEditHistoryLabel(operation);
  return store().commitDocumentChange(label, before, after);
});

function run(id: string, command: CropGeometryCommand, values: Record<string, unknown>) {
  const parsed = parseEditorCommandParameters(EDITOR_COMMAND_PARAMETERS_V1[id]!, values);
  if (!parsed.ok) throw new Error(parsed.code);
  return runCropGeometryCommand(command, parsed.value);
}

beforeEach(() => {
  executed.length = 0;
  executeManualDocumentGeometry.mockClear();
  const layer = createRasterLayer({ height: 40, id: 'photo', name: 'Photo', width: 60 });
  store().setDocument(createDocument({ activeLayerId: 'photo', height: 40, layers: [layer], name: 'Photo', width: 60 }));
  store().setResourceBridge({ executeManualDocumentGeometry, maxTextureSize: 4096 } as unknown as LayerResourceBridge);
});

afterEach(() => {
  useEditorStore.setState(initialState, true);
});

describe('crop and angle-rotation commands with values', () => {
  it.each([
    ['editor.image.crop-to-shape', 'crop-to-shape', { place: 'center', shape: '1:1' }, { width: 40, height: 40 }, 'Crop'],
    ['editor.image.crop-to-shape', 'crop-to-shape', { place: 'right', shape: '4:5' }, { width: 32, height: 40 }, 'Crop'],
    ['editor.image.crop-to-box', 'crop-to-box', { height: 20, width: 30, x: 10, y: 5 }, { width: 30, height: 20 }, 'Crop'],
    ['editor.image.rotate-by-angle', 'rotate-by-angle', { corners: 'crop', degrees: 3 }, { width: 54, height: 36 }, 'Rotate Image'],
    ['editor.image.rotate-by-angle', 'rotate-by-angle', { corners: 'keep', degrees: -12 }, { width: 68, height: 52 }, 'Rotate Image'],
    ['editor.image.rotate-by-angle', 'rotate-by-angle', { corners: 'crop', degrees: 60 }, { width: 32, height: 21 }, 'Rotate Image'],
    ['editor.image.rotate-by-angle', 'rotate-by-angle', { corners: 'crop', degrees: 90 }, { width: 40, height: 60 }, 'Rotate 90° right'],
    ['editor.image.rotate-by-angle', 'rotate-by-angle', { corners: 'keep', degrees: 180 }, { width: 60, height: 40 }, 'Rotate 180°'],
  ] as const)('%s awaits geometry, returns a receipt, and undoes in one step (%o)', async (id, command, values, expectedSize, expectedLabel) => {
    const before = store().document!;
    const receipt = await run(id, command, values);
    const after = store().document!;
    expect(receipt).toEqual({
      documentRevisionAfter: after.revision,
      documentRevisionBefore: before.revision,
      sideEffect: 'document',
      status: 'applied',
    });
    expect({ width: after.width, height: after.height }).toEqual(expectedSize);
    expect(store().history.undoStack).toHaveLength(1);
    expect(store().history.undoStack[0]?.label).toBe(expectedLabel);
    store().undo();
    expect(store().document).toMatchObject({ width: 60, height: 40, layers: before.layers });
  });

  it('places crop-to-shape across all nine anchors inside the photo', () => {
    expect(cropToShapeRect({ width: 60, height: 40 }, '1:1', 'top-left')).toEqual({ x: 0, y: 0, width: 40, height: 40 });
    expect(cropToShapeRect({ width: 60, height: 40 }, '1:1', 'center')).toEqual({ x: 10, y: 0, width: 40, height: 40 });
    expect(cropToShapeRect({ width: 60, height: 40 }, '1:1', 'bottom-right')).toEqual({ x: 20, y: 0, width: 40, height: 40 });
    expect(cropToShapeRect({ width: 40, height: 60 }, '1:1', 'bottom')).toEqual({ x: 0, y: 20, width: 40, height: 40 });
  });

  it('rotates layer styles and skips crop witness consistently across 45° for rotate-by-angle corners crop', async () => {
    const shadow = { enabled: true, id: 's', params: { angle: 100, distance: 4 }, type: 'drop-shadow' } as Layer['styles'][number];
    for (const degrees of [3, 45, 46, 60] as const) {
      const layer = { ...createRasterLayer({ height: 40, id: 'photo', name: 'Photo', width: 60 }), styles: [shadow] };
      store().setDocument(createDocument({ activeLayerId: 'photo', height: 40, layers: [layer], name: 'Photo', width: 60 }));
      const operation = planCropGeometryCommand('rotate-by-angle', { corners: 'crop', degrees }, { width: 60, height: 40 });
      expect(operation, String(degrees)).toMatchObject({ kind: 'crop', pastEdges: true });
      await run('editor.image.rotate-by-angle', 'rotate-by-angle', { corners: 'crop', degrees });
      expect(store().document?.layers[0]?.styles[0]?.params, String(degrees)).toMatchObject({ angle: 100 + degrees, distance: 4 });
      const cmd = store().history.undoStack.at(-1)!;
      expect(cmd.label, String(degrees)).toBe('Rotate Image');
      expect(historyRecordedWitnessV1(cmd), String(degrees)).toBeNull();
    }

    await run('editor.image.crop-to-box', 'crop-to-box', { x: 4, y: 4, width: 20, height: 16 });
    const cropCmd = store().history.undoStack.at(-1)!;
    const witness = readHistoryRecordedPayloadV1(historyRecordedWitnessV1(cropCmd), cropCmd);
    expect(witness?.payload).toMatchObject({ kind: 'crop', x: 4, y: 4, width: 20, height: 16 });
  });

  it.each([
    ['photo already in that shape', 'editor.image.crop-to-shape', 'crop-to-shape', { place: 'center', shape: '3:2' }, /already has the 3:2 shape/],
    ['original shape', 'editor.image.crop-to-shape', 'crop-to-shape', { place: 'center', shape: 'original' }, /already has its original shape/],
    ['box leaving photo on right', 'editor.image.crop-to-box', 'crop-to-box', { height: 20, width: 30, x: 35, y: 0 }, /60 × 40 px/],
    ['box leaving photo on bottom', 'editor.image.crop-to-box', 'crop-to-box', { height: 25, width: 20, x: 0, y: 20 }, /60 × 40 px/],
    ['box covering whole photo', 'editor.image.crop-to-box', 'crop-to-box', { height: 40, width: 60, x: 0, y: 0 }, /covers the whole photo/],
    ['zero rotation angle', 'editor.image.rotate-by-angle', 'rotate-by-angle', { corners: 'crop', degrees: 0 }, /0°/],
  ] as const)('refuses %s and leaves the document unchanged', async (_label, id, command, values, expectedReason) => {
    const before = store().document!;
    const receipt = await run(id, command, values);
    expect(receipt).toMatchObject({ status: 'no-op', reason: expect.stringMatching(expectedReason) as string });
    expect(store().document).toBe(before);
    expect(executeManualDocumentGeometry).not.toHaveBeenCalled();
  });

  it('refuses keep-corners rotation when turned canvas exceeds the device texture limit', async () => {
    store().setResourceBridge({ executeManualDocumentGeometry, maxTextureSize: 64 } as unknown as LayerResourceBridge);
    const before = store().document!;
    const receipt = await run('editor.image.rotate-by-angle', 'rotate-by-angle', { corners: 'keep', degrees: 30 });
    expect(receipt).toMatchObject({ status: 'no-op', reason: expect.stringMatching(/64 px limit/) as string });
    expect(store().document).toBe(before);
    expect(executeManualDocumentGeometry).not.toHaveBeenCalled();
  });

  it('rejects out-of-range, wrong-type, or missing parameters before running', () => {
    expect(parseEditorCommandParameters(EDITOR_COMMAND_PARAMETERS_V1['editor.image.crop-to-shape']!, { shape: 'free', place: 'center' })).toEqual({ ok: false, code: 'params-invalid' });
    expect(parseEditorCommandParameters(EDITOR_COMMAND_PARAMETERS_V1['editor.image.crop-to-shape']!, { place: 'top' })).toEqual({ ok: false, code: 'params-missing' });
    expect(parseEditorCommandParameters(EDITOR_COMMAND_PARAMETERS_V1['editor.image.crop-to-box']!, { x: -1, y: 0, width: 10, height: 10 })).toEqual({ ok: false, code: 'params-out-of-bounds' });
    expect(parseEditorCommandParameters(EDITOR_COMMAND_PARAMETERS_V1['editor.image.crop-to-box']!, { x: 0, y: 0, width: 0, height: 10 })).toEqual({ ok: false, code: 'params-out-of-bounds' });
    expect(parseEditorCommandParameters(EDITOR_COMMAND_PARAMETERS_V1['editor.image.rotate-by-angle']!, { degrees: 181, corners: 'crop' })).toEqual({ ok: false, code: 'params-out-of-bounds' });
    expect(parseEditorCommandParameters(EDITOR_COMMAND_PARAMETERS_V1['editor.image.rotate-by-angle']!, { degrees: 3, corners: 'stretch' })).toEqual({ ok: false, code: 'params-invalid' });
  });
});

describe('tool-options.crop.* preview commands', () => {
  it('tells a program on all nine commands that the frame is only a preview and names the direct command', () => {
    const started = vi.fn(() => true);
    const commands = cropPresetCommands(started, true);
    expect(commands).toHaveLength(9);
    for (const command of commands) {
      const expected = command.id === 'tool-options:crop:straighten' ? STRAIGHTEN_PREVIEW_AUTOMATION_NOTE : CROP_PREVIEW_AUTOMATION_NOTE;
      expect(command.run(), command.id).toBe(expected);
    }
    expect(started).toHaveBeenCalledTimes(9);

    const refusedCommands = cropPresetCommands(() => false, true);
    for (const command of refusedCommands) {
      expect(command.run()).toBe(false);
    }
  });

  it('unlocks Free ratio when a person opens Crop to Box after a locked aspect preset', () => {
    store().updateToolOptions({ cropAspectRatio: '4:5' });
    const startCropPreview = vi.fn(() => true);
    openCropFrameForPerson({ startCropPreview } as unknown as CanvasActions, true);
    expect(store().activeTool).toBe('crop');
    expect(store().toolOptions.cropAspectRatio).toBe('free');
    expect(startCropPreview).toHaveBeenCalledWith('canvas', undefined, true);
  });
});
