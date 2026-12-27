// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { commandPaletteDisplayTitle } from '@/lib/command/commandPaletteCopy';
import { searchPaletteCommands } from '@/lib/command/commandPaletteSearch';
import { admitQuickPhotoEditDocument, QUICK_PHOTO_EDITS } from '@/lib/command/quickPhotoEditCatalog';
import { executePreparedEditorCommand, prepareEditorCommandExecution } from '@/lib/automation/recipe/editorCommandExecution';
import { createBlankDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { rasterizeRectangle } from '@/model/Selection';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { EditorCommandRegistryProvider } from '@/ui/automation/shared/EditorCommandRegistry';
import { MenuBar } from '@/ui/layout/MenuBar';
import { planQuickPhotoEdit, runQuickPhotoEdit } from './quickPhotoEdit';

const palette = vi.hoisted(() => ({ latest: [] as readonly PaletteCommand[] }));
vi.mock('@/ui/primitives/Tooltip', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/primitives/Tooltip')>()),
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => null }));
vi.mock('@/ui/layout/CommandPalette', () => ({
  CommandPalette: ({ commands }: { commands: readonly PaletteCommand[] }) => { palette.latest = commands; return null; },
}));
vi.mock('@/ui/hosted/HostedAccessGate', () => ({ HostedAccountButton: () => null }));
vi.mock('@/ui/layout/lazyEditorChrome', () => ({ NextStepsStripMount: () => null }));

const original = useEditorStore.getState();
let commands: readonly PaletteCommand[] = [];

async function collectPaletteCommands(document: Document | null): Promise<readonly PaletteCommand[]> {
  palette.latest = [];
  act(() => useEditorStore.setState({ document, experienceMode: 'pro', hubOpen: false, showPanels: true }));
  render(<EditorCommandRegistryProvider><MenuBar /></EditorCommandRegistryProvider>);
  fireEvent.keyDown(window, { key: 'k', metaKey: true });
  await waitFor(() => expect(palette.latest.some((cmd) => cmd.id === 'editor.image.make-it-brighter')).toBe(true), { timeout: 20_000 });
  const list = palette.latest;
  cleanup();
  return list;
}

beforeAll(async () => {
  commands = await collectPaletteCommands(createBlankDocument(32, 32));
}, 60_000);

afterEach(() => {
  cleanup();
});

afterAll(() => {
  act(() => useEditorStore.setState(original));
});

const ranked = (query: string, list = commands) =>
  searchPaletteCommands(list, query, [], commandPaletteDisplayTitle).matches.map((match) => `${match.command.group} > ${match.command.title}`);

describe('Search Commands quick photo edits', () => {
  const RESULT_WORDS: ReadonlyArray<readonly [query: string, first: string, second: string]> = [
    ['brighten', 'Image > Make It Brighter', 'Image > Brightness-Contrast'],
    ['brighter', 'Image > Make It Brighter', 'Image > Brightness-Contrast'],
    ['lighter', 'Image > Make It Brighter', 'Image > Brightness-Contrast'],
    ['too dark', 'Image > Make It Brighter', 'Image > Brightness-Contrast'],
    ['darken', 'Image > Make It Darker', 'Image > Brightness-Contrast'],
    ['darker', 'Image > Make It Darker', 'Image > Brightness-Contrast'],
    ['too bright', 'Image > Make It Darker', 'Image > Brightness-Contrast'],
    ['warmer', 'Image > Make It Warmer', 'Image > Color Temperature'],
    ['too cold', 'Image > Make It Warmer', 'Image > Color Temperature'],
    ['cooler', 'Image > Make It Cooler', 'Image > Color Temperature'],
    ['too warm', 'Image > Make It Cooler', 'Image > Color Temperature'],
    ['more color', 'Image > More Color', 'Image > Hue-Saturation'],
    ['less color', 'Image > Less Color', 'Image > Hue-Saturation'],
    ['more contrast', 'Image > More Contrast', 'Image > Brightness-Contrast'],
    ['flat', 'Image > More Contrast', 'Image > Brightness-Contrast'],
    ['crisper', 'Image > Make It Sharper', 'Filter > Sharpen'],
    ['sharper', 'Image > Make It Sharper', 'Filter > Sharpen'],
    ['softer', 'Image > Make It Softer', 'Filter > Gaussian Blur'],
  ];

  it('lists the quick edit first and its slider window second for all 18 result words', () => {
    for (const [query, first, second] of RESULT_WORDS) {
      const hits = ranked(query);
      expect(hits.slice(0, 2), `query "${query}"`).toEqual([first, second]);
    }
  });

  it('keeps tool names opening their windows first', () => {
    expect(ranked('brightness')[0]).toBe('Image > Brightness-Contrast');
    expect(ranked('contrast')[0]).toBe('Image > Brightness-Contrast');
    expect(ranked('white balance')[0]).toBe('Image > Color Temperature');
    expect(ranked('exposure')[0]).toBe('Image > Exposure');
    expect(ranked('sharpen')[0]).toBe('Filter > Sharpen');
  });

  it('disables quick edits with the standard reason when no photo is open', async () => {
    const closed = await collectPaletteCommands(null);
    for (const { id } of QUICK_PHOTO_EDITS) {
      const row = closed.find((command) => command.id === id);
      expect(row?.enabled).toBe(false);
      expect(row?.disabledReason).toBe('Open or create a document first');
    }
  });
});

function sampleRgba(width: number, height: number, rgb: readonly [number, number, number]): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = rgb[0];
    data[i * 4 + 1] = rgb[1];
    data[i * 4 + 2] = rgb[2];
    data[i * 4 + 3] = 255;
  }
  return data;
}

describe('runQuickPhotoEdit execution, Undo, selection, layers, and locks', () => {
  function setupPhoto(doc: Document, rgb: readonly [number, number, number]) {
    const showToast = vi.fn();
    const bridge = {
      captureCompositeSample: () => ({ width: doc.width, height: doc.height, data: sampleRgba(doc.width, doc.height, rgb) }),
    } as unknown as LayerResourceBridge;
    useEditorStore.getState().setDocument(doc);
    useEditorStore.setState({ resourceBridge: bridge });
    return { showToast, actions: { showToast } as unknown as Parameters<typeof runQuickPhotoEdit>[1] };
  }

  it('adds one adjustment layer with one Undo step and Ask’s measured sentence', async () => {
    const doc = createBlankDocument(16, 16);
    const { showToast, actions } = setupPhoto(doc, [90, 90, 90]);
    const result = await runQuickPhotoEdit('editor.image.make-it-brighter', actions);
    expect(result.ok).toBe(true);
    expect(result.changed).toBe(true);
    expect(result.message).toMatch(/^Brighter,/);
    expect(showToast).toHaveBeenCalledWith(result.message, 'success');

    const after = useEditorStore.getState().document!;
    expect(after.layers).toHaveLength(2);
    expect(after.layers[1]!.type).toBe('adjustment');
    expect(after.layers[1]!.name).toBe('Make It Brighter');
    expect(after.layers[1]!.effects.length).toBeGreaterThanOrEqual(1);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.layers).toHaveLength(1);
  });

  it('handles multiple layers, partial selections, and locked layers with Ask’s rules', async () => {
    const base = createBlankDocument(16, 16);
    const top = createRasterLayer({ id: 'top', name: 'Top', width: 16, height: 16 });
    const selection = rasterizeRectangle({ x: 2, y: 2, w: 8, h: 8 }, { width: 16, height: 16, antialias: false });
    const layered: Document = { ...base, layers: [...base.layers, top], selection };
    const { actions } = setupPhoto(layered, [110, 110, 110]);

    const res = await runQuickPhotoEdit('editor.image.make-it-warmer', actions);
    expect(res.ok).toBe(true);
    expect(res.changed).toBe(true);
    const after = useEditorStore.getState().document!;
    expect(after.layers).toHaveLength(3);
    expect(after.layers[2]!.effects[0]!.area).toBeDefined();

    // Locked single layer is refused without changing the document or History.
    const lockedDoc: Document = { ...base, layers: [{ ...base.layers[0]!, locked: true }] };
    const lockedSetup = setupPhoto(lockedDoc, [110, 110, 110]);
    const refused = await runQuickPhotoEdit('editor.image.make-it-warmer', lockedSetup.actions);
    expect(refused.ok).toBe(false);
    expect(refused.status).toBe('no-op');
    expect(useEditorStore.getState().document!.layers).toHaveLength(1);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('masks whole-photo edits to the product on white backdrops, clamps 24 MP sharpen, and enforces automation receipts & unified admission', async () => {
    // 1. White-backdrop product photo installs a product mask and undoes cleanly.
    const studioDoc = createBlankDocument(32, 32);
    const studioRgba = new Uint8Array(32 * 32 * 4);
    for (let y = 0; y < 32; y += 1) {
      for (let x = 0; x < 32; x += 1) {
        const inside = x >= 10 && x < 22 && y >= 10 && y < 22;
        const off = (y * 32 + x) * 4;
        studioRgba[off] = inside ? 90 : 255;
        studioRgba[off + 1] = inside ? 70 : 255;
        studioRgba[off + 2] = inside ? 60 : 255;
        studioRgba[off + 3] = 255;
      }
    }
    const installedMasks: Array<{ id: string; alpha8: Uint8Array }> = [];
    const disposedIds: string[] = [];
    const studioBridge = {
      captureCompositeSample: () => ({ width: 32, height: 32, data: studioRgba }),
      installLayerMaskCheckedAsync: async (layer: { id: string }, _w: number, _h: number, alpha8: Uint8Array) => {
        installedMasks.push({ id: layer.id, alpha8 });
        return true;
      },
      createMask: vi.fn(),
      uploadMaskTopDown: vi.fn(),
      disposeLayer: (id: string) => { disposedIds.push(id); },
    } as unknown as LayerResourceBridge;
    useEditorStore.getState().setDocument(studioDoc);
    useEditorStore.setState({ resourceBridge: studioBridge });
    const studioRes = await runQuickPhotoEdit('editor.image.make-it-warmer', null);
    expect(studioRes.ok).toBe(true);
    expect(studioRes.status).toBe('applied');
    expect(installedMasks).toHaveLength(1);
    expect(installedMasks[0]!.alpha8[0]).toBe(0); // white backdrop corner protected
    expect(installedMasks[0]!.alpha8[16 * 32 + 16]).toBeGreaterThan(200); // product center edited
    expect(useEditorStore.getState().document!.layers[1]!.hasMask).toBe(true);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.layers).toHaveLength(1);
    expect(disposedIds).toEqual([installedMasks[0]!.id]);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document!.layers).toHaveLength(2);
    expect(studioBridge.uploadMaskTopDown).toHaveBeenCalledTimes(1);

    // 1b. Importing quickPhotoEdit.worker on the main thread must never hijack window.onmessage.
    expect(globalThis.onmessage).toBeNull();

    // 2. 24 MP sharpen clamps stdDev to OP_REGISTRY.sharpen max (4).
    const bigDoc = createBlankDocument(6000, 4000);
    const { analysePhotoStatistics } = await import('@/lib/automation/agent/creativePartner/photoStatistics');
    const midStats = analysePhotoStatistics(sampleRgba(16, 16, [110, 110, 110]), undefined, { width: 16, height: 16 })!;
    const sharpPlan = planQuickPhotoEdit({ askText: 'Make it sharper', document: bigDoc, tier: 'S0', stats: midStats });
    expect(sharpPlan.kind).toBe('edit');
    if (sharpPlan.kind === 'edit') {
      const sharpenNode = sharpPlan.nodes.find((node) => node.type === 'sharpen');
      expect(sharpenNode?.params.stdDev).toBeLessThanOrEqual(4);
    }

    // 3. Bright-enough photo triggers Ask's askedForLightItHas already-satisfied guard.
    const brightRgba = sampleRgba(16, 16, [238, 238, 238]);
    const brightStats = analysePhotoStatistics(brightRgba, undefined, { width: 16, height: 16 })!;
    const brightPlan = planQuickPhotoEdit({ askText: 'Make it brighter', document: studioDoc, tier: 'S0', stats: brightStats });
    expect(brightPlan.kind).toBe('already-satisfied');

    // 4. Unified admission refuses non-empty lutAssets in both menu availability and runtime.
    const lutDoc: Document = {
      ...studioDoc,
      layers: [...studioDoc.layers, createRasterLayer({ id: 'top-lut', name: 'Top', width: 32, height: 32 })],
      lutAssets: { 'lut-1': { id: 'lut-1', title: 'Test', digest: '0'.repeat(64), size: 2, domainMin: [0, 0, 0], domainMax: [1, 1, 1], data: new Float32Array(24) } },
    };
    expect(admitQuickPhotoEditDocument(lutDoc).ok).toBe(false);

    // 5. Automation executePreparedEditorCommand throws EditorCommandRefusalError on missing bridge
    // and resolves with status: 'nothing-done' on already-satisfied.
    const freshDoc = createBlankDocument(16, 16);
    useEditorStore.getState().setDocument(freshDoc);
    useEditorStore.setState({ resourceBridge: null });
    const noCanvasPrepared = prepareEditorCommandExecution(commands, { id: 'editor.image.make-it-brighter' });
    await expect(executePreparedEditorCommand(noCanvasPrepared)).rejects.toThrow(/cannot be read/i);

    setupPhoto(freshDoc, [128, 128, 128]);
    const vividPrepared = prepareEditorCommandExecution(commands, { id: 'editor.image.more-color' });
    const vividExec = await executePreparedEditorCommand(vividPrepared);
    expect(vividExec.result).toMatchObject({ status: 'nothing-done', reason: expect.any(String) });
  });
});
