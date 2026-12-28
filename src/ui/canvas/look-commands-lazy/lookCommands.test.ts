import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/vector/vector', async (load) => ({
  ...(await load<typeof import('@/lib/vector/vector')>()),
  renderVectorToPixels: (_content: unknown, width: number, height: number) => new Uint8ClampedArray(width * height * 4).fill(255),
}));

import type { Compositor } from '@/engine/Compositor';
import { LOOK_COMMAND_VALUES } from '@/lib/automation/recipe/commandValues/look';
import { executePreparedEditorCommand, prepareEditorCommandExecution } from '@/lib/automation/recipe/editorCommandExecution';
import type { EditorCommandSource } from '@/lib/automation/recipe/editorCommands';
import { registerShopReadyPort } from '@/lib/shell/shopReadyState';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { lookCommand } from '@/ui/layout/menuBar/lookCommand';

import type { LookCommand } from './lookCommands';

const size = { width: 480, height: 320 };
const state = () => useEditorStore.getState();
/** An even gray: no sky, no words, no thing. */
const gray = async () => ({ ...size, data: new Uint8Array(size.width * size.height * 4).fill(200).map((value, i) => (i % 4 === 3 ? 255 : value)) });
const open = vi.fn();
let letGo = () => {};

beforeEach(() => {
  open.mockClear();
  const photo = createRasterLayer({ ...size, id: 'photo', name: 'Photo' });
  state().setDocument(createDocument({ ...size, name: 'Photo', layers: [photo], activeLayerId: photo.id }));
  const laid = () => true;
  state().setResourceBridge({
    applyImage: laid, createLayer: laid, disposeLayer: laid, installLayerPixelsChecked: laid, installLayerPixelsCheckedAsync: async () => true, maxTextureSize: 8192, replaceLayerPixelsChecked: laid,
  } as unknown as LayerResourceBridge);
  const renderer = { isContextLost: () => false, captureCompositeSampleAsync: gray, readCompositePixelsSrgbAsync: gray, readCompositeRegionPixelsSrgbAsync: async () => null } as unknown as Compositor;
  letGo = registerShopReadyPort({ editIsActive: () => false, find: async () => null, markDirty: () => {}, mend: async () => {}, notify: () => {}, renderer: () => renderer });
});
afterEach(() => { letGo(); state().setDocument(null); state().setResourceBridge(null); });

const run = async (id: string, command: LookCommand, parameters?: unknown) => {
  const [group, title] = id.split('.').slice(1) as [string, string];
  const source: EditorCommandSource = { id: `${group}:${title}`, enabled: true, group, run: lookCommand(command, {} as CanvasActions, open), title };
  return (await executePreparedEditorCommand(prepareEditorCommandExecution([source], parameters ? { id, parameters } : { id, allowUi: true }))).result;
};
const screenshot = { size: 'slide', background: 'plain', softened: 1, color: '#204060', frame: 'none', trimEmptyRim: false, space: 40, corners: 8, shadow: 'soft' };
const print = { kind: 'print', colors: 3, detail: 50, smoothness: 50, leaveBackgroundOut: false };
const words = { words: 'Oak', left: 0.5, top: 0.5, right: 0.4, bottom: 0.6 };
const light = { light: 3, x: 0.5, y: 0.5, strength: 50, size: 40, warmth: 0, softness: 50 };

describe('look commands with their values given', () => {
  it('changes the photo in one step, without the window, and one Undo takes it back', async () => {
    const before = state().document!;
    expect(await run('editor.image.screenshot', 'screenshot', screenshot)).toEqual({
      status: 'applied', sideEffect: 'document', documentRevisionBefore: before.revision, documentRevisionAfter: state().document!.revision,
    });
    expect([state().document!.width, state().document!.height, state().history.undoStack.length]).toEqual([1920, 1080, 1]);
    expect(open).not.toHaveBeenCalled();
    state().undo();
    expect(state().document!.layers).toEqual(before.layers);
  });

  it('opens the window when no values are given', async () => {
    await run('editor.image.sky', 'sky');
    expect(open).toHaveBeenCalledOnce();
  });

  it('says that nothing was found, which is no failure', async () => {
    const before = state().document;
    expect(await run('editor.image.sky', 'sky', { mood: 'golden', strength: 80, landLight: 50 })).toMatchObject({ status: 'nothing-done', found: 0 });
    expect(await run('editor.select.sky', 'select-sky', {})).toMatchObject({ status: 'nothing-done', found: 0 });
    expect(state().document).toBe(before);
  });

  it.each([
    ['editor.select.replace-background', 'replace-background', { background: 'color', color: '#ffffff' }, 'editor.select.subject'],
    ['editor.filter.background-blur', 'background-blur', { blur: 50, ground: 'none', groundHeight: 0 }, 'editor.select.subject'],
    ['editor.edit.move-a-thing', 'move-thing', { right: -40, down: 0 }, 'editor.select.subject'],
    ['editor.filter.recover-detail', 'recover-detail', { strength: 0 }, 'strength of 0'],
    ['editor.image.quiet-a-thing', 'quiet-a-thing', { quiet: 60 }, 'Nothing is selected'],
    ['editor.image.add-light', 'add-light', light, 'Send light 1'],
    ['editor.image.match-color-to-reference', 'match-color', { reference: 9, strength: 50 }, 'no photo 9'],
    ['editor.image.learn-from-pair', 'learn-from-pair', { before: 8, after: 9 }, 'no photo 8'],
    ['editor.edit.change-words-in-photo', 'change-words', words, 'too small'],
    ['editor.layer.turn-into-shapes', 'turn-into-shapes', print, 'at least'],
  ] as const)('%s says what it needs and leaves the photo alone', async (id, command, values, reason) => {
    useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
    const before = state().document;
    await expect(run(id, command, values)).rejects.toThrow(reason);
    expect([state().document, state().history.undoStack.length]).toEqual([before, 0]);
  });

  it('refuses a number outside its limits instead of bending it', async () => {
    for (const [id, specs] of Object.entries(LOOK_COMMAND_VALUES)) {
      const number = specs.find((spec) => spec.kind === 'number');
      if (number?.kind !== 'number') continue;
      const fitting = Object.fromEntries(specs.map((spec) => [spec.name, spec.kind === 'number' ? spec.min : spec.kind === 'enum' ? spec.options[0] : spec.kind === 'boolean' ? true : spec.kind === 'color' ? '#ffffff' : 'Oak']));
      await expect(run(id, 'sky', { ...fitting, [number.name]: number.max + 1 }), id).rejects.toThrow('params-out-of-bounds');
    }
    expect(open).not.toHaveBeenCalled();
  });
});
