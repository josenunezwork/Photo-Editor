import { beforeEach, describe, expect, it, vi } from 'vitest';

import { EDITOR_COMMAND_PARAMETERS_V1 } from '@/lib/automation/recipe/editorCommandExecution';
import { parseEditorCommandParameters } from '@/lib/automation/recipe/editorCommandParameters';
import { noticeIsGathered, operationNotificationPolicy } from '@/lib/platform/notifications';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

import { runCanvasCommand, type CanvasCommandRuns } from './canvasCommandRuns';

const state = () => useEditorStore.getState();
/** The canvas's own resize, as far as the document goes. */
const resize = vi.fn(async ({ height, width }: { height: number; width: number }) => {
  const before = state().document!;
  state().commitDocumentChange('Image size', before, { ...before, height, revision: before.revision + 1, width });
});
const actions = {
  fitToWindow: () => undefined,
  readExportPreviewPixels: async ({ rect }: { rect: { h: number; w: number } }) => ({ data: new Uint8Array(rect.w * rect.h * 4).fill(255) }),
  resizeCanvas: resize, scaleImage: resize,
} as unknown as CanvasActions;

function run(id: string, command: keyof CanvasCommandRuns, values: Record<string, unknown>, using = actions): Promise<unknown> {
  const parsed = parseEditorCommandParameters(EDITOR_COMMAND_PARAMETERS_V1[id]!, values);
  if (!parsed.ok) throw new Error(parsed.code);
  return runCanvasCommand(command, parsed.value, using);
}
const IMAGE_SIZE = { height: 20, keepShape: true, pixels: 'smooth', width: 30 };

beforeEach(() => {
  resize.mockClear();
  const layers = ['bottom', 'middle', 'top'].map((id) => createRasterLayer({ height: 40, id, name: id, width: 60 }));
  state().setDocument(createDocument({ activeLayerId: 'top', height: 40, layers, name: 'Photo', width: 60 }));
});

describe('canvas commands that carry their values', () => {
  it.each([
    ['editor.image.image-size', 'image-size', IMAGE_SIZE],
    ['editor.image.canvas-size', 'canvas-size', { anchor: 'left', fill: 'transparent', height: 50, width: 60 }],
    ['editor.view.new-guide', 'new-guide', { direction: 'horizontal', position: 40 }],
    ['editor.layer.duplicate-layer-with-options', 'duplicate-layer', { layer: 3 }],
  ] as const)('%s gives a receipt and is one Undo step', async (id, command, values) => {
    const before = state().document!;
    expect(await run(id, command, values)).toEqual({
      documentRevisionAfter: state().document!.revision, documentRevisionBefore: before.revision, sideEffect: 'document', status: 'applied',
    });
    expect(state().document!.revision).toBeGreaterThan(before.revision);
    expect(state().history.undoStack).toHaveLength(1);
    state().undo();
    expect(state().document).toMatchObject({ guides: before.guides, height: 40, layers: before.layers, width: 60 });
  });

  it('counts layers from the top of the panel', async () => {
    await run('editor.layer.duplicate-layer-with-options', 'duplicate-layer', { layer: 3 });
    expect(state().document!.layers.map((layer) => layer.name)).toEqual(['bottom', 'bottom copy', 'middle', 'top']);
  });

  it.each([
    ['a height that does not go with the width', 'editor.image.image-size', 'image-size', { ...IMAGE_SIZE, height: 21 }, /height of 20/],
    ['Detail for a smaller photo', 'editor.image.image-size', 'image-size', { ...IMAGE_SIZE, pixels: 'detail' }, /smooth/],
    ['a color that is not given', 'editor.image.canvas-size', 'canvas-size', { anchor: 'top', fill: 'color', height: 50, width: 60 }, /#ffffff/],
    ['a color where nothing is added', 'editor.image.canvas-size', 'canvas-size', { anchor: 'top', color: '#ffffff', fill: 'color', height: 30, width: 50 }, /transparent/],
    ['a guide outside the photo', 'editor.view.new-guide', 'new-guide', { direction: 'horizontal', position: 41 }, /0 to 40/],
    ['a layer that is not there', 'editor.layer.duplicate-layer-with-options', 'duplicate-layer', { layer: 4 }, /1 to 3/],
  ] as const)('refuses %s, says what fits, and changes nothing', async (_what, id, command, values, reason) => {
    const { document } = state();
    expect(await run(id, command, values)).toMatchObject({ reason: expect.stringMatching(reason) as string, status: 'no-op' });
    expect(state().document).toBe(document);
    expect(resize).not.toHaveBeenCalled();
  });

  it.each([
    ['the size the photo has', 'editor.image.image-size', 'image-size', { ...IMAGE_SIZE, height: 40, width: 60 }, /already/],
    ['a photo of one color', 'editor.image.trim', 'trim', { basis: 'automatic', bottom: true, left: true, margin: 0, right: true, tolerance: 8, top: true }, /nothing would be left/],
  ] as const)('takes %s as nothing to do, not as a failure', async (_what, id, command, values, reason) => {
    const { document } = state();
    expect(await run(id, command, values)).toMatchObject({ reason: expect.stringMatching(reason) as string, status: 'nothing-done' });
    expect(state().document).toBe(document);
  });

  it('gives the program the words the app gives a person when the canvas cannot do it', async () => {
    const full = { ...actions, scaleImage: () => { noticeIsGathered('Not enough memory.', 'refused', operationNotificationPolicy(null, 'refused')); } } as unknown as CanvasActions;
    expect(await run('editor.image.image-size', 'image-size', IMAGE_SIZE, full)).toMatchObject({ reason: 'Not enough memory.', status: 'no-op' });
  });
});
