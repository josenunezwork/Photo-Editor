// @vitest-environment jsdom
// Rows whose store action would return early must be disabled and say why, in the menu and in the command list
// that the palette and automation both read.
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface Row { label: string; children?: Row[]; disabled?: boolean; disabledReason?: string }
type Commands = Parameters<typeof prepareEditorCommandExecution>[0];

const captured = new Map<string, Row[]>();
let registered: Commands = [];

vi.mock('@/ui/primitives/Dropdown', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/primitives/Dropdown')>()),
  Dropdown: ({ items, trigger }: { items: Row[]; trigger: { props?: { children?: unknown } } }) => {
    captured.set(String(trigger.props?.children), items);
    return null;
  },
}));
vi.mock('@/ui/primitives/Tooltip', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/primitives/Tooltip')>()),
  Tooltip: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => null }));
vi.mock('@/ui/automation/shared/EditorCommandRegistry', () => ({
  useEditorCommandRegistry: () => ({
    clearCommands: vi.fn(),
    getCommands: () => [],
    getSnapshot: () => ({ commands: [], state: 'unpopulated', surfaceScope: null }),
    registerCommands: (commands: Commands) => { registered = commands; return { release: vi.fn() }; },
  }),
}));
vi.mock('@/lib/automation/recipe/executionGate', async (original) => {
  const module = await original<typeof import('@/lib/automation/recipe/executionGate')>();
  return { ...module, automationExecutionGate: new module.AutomationExecutionGate({ lockManager: { request: async (_name, _options, work) => work() } }) };
});
vi.mock('@/ui/layout/CommandPalette', () => ({ CommandPalette: () => null }));
vi.mock('@/ui/hosted/HostedAccessGate', () => ({ HostedAccountButton: () => null }));
vi.mock('@/ui/canvas/overlay/ContextualActionBar', () => ({ CONTEXTUAL_ACTION_BAR_PORTAL_ID: 'test-contextual-actions', ContextualActionBar: () => null }));

import { prepareEditorCommandExecution } from '@/lib/automation/recipe/editorCommandExecution';
import type { AutomationEditorStatus } from '@/lib/automation/recipe/status';
import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer, type Layer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { AutomationMutationExecutor } from '@/ui/automation/shared/automationMutationExecutor';

import { MenuBar } from './MenuBar';

const raster = (id: string, overrides: Partial<Layer> = {}): Layer => ({
  ...createRasterLayer({ id, name: id, width: 80, height: 60, offset: { x: -10, y: -5 } }), ...overrides,
});

// Arrange moves the whole layer selection, so each render starts from the selection a click on the active row makes.
function show(layers: Layer[], activeLayerId: string, selected = false, selectedLayerIds = [activeLayerId]): void {
  const data = new Float32Array(100 * 80);
  for (let y = 20; y < 50; y += 1) data.fill(1, y * 100 + 30, y * 100 + 50);
  const base = createDocument({ name: 'Rows', width: 100, height: 80, layers, activeLayerId });
  const document = selected ? { ...base, selection: createSelectionFromMask(100, 80, data) } : base;
  useEditorStore.setState({ document, activeLayerId, selectedLayerIds, experienceMode: 'pro', hubOpen: false, showPanels: true });
  render(<MenuBar />);
}

function row(label: string): Row {
  const visit = (items: Row[]): Row | undefined => {
    for (const item of items) {
      const found = item.label === label ? item : item.children && visit(item.children);
      if (found) return found;
    }
    return undefined;
  };
  return visit(captured.get('Layer') ?? [])!;
}

function expectRefused(label: string, id: string, reason: string): void {
  expect(row(label), label).toMatchObject({ disabled: true, disabledReason: reason });
  expect(registered.find((command) => command.automation?.id === id), id).toMatchObject({ enabled: false, disabledReason: reason });
}

/** The executor every automation route uses, reading the commands the mounted menu registered. */
const executor = new AutomationMutationExecutor({
  assertDocumentTransitionIdle: () => {},
  getEditorCommands: () => registered,
  getStatus: () => {
    const { document } = useEditorStore.getState();
    return { document: document && { id: document.id, revision: document.revision } } as AutomationEditorStatus;
  },
} as ConstructorParameters<typeof AutomationMutationExecutor>[0]);

const undoLength = () => useEditorStore.getState().history.undoStack.length;

async function run(name: string): Promise<string> {
  let outcome = '';
  await act(async () => { outcome = (await executor.runEditorCommand({ id: 'editor.layer.' + name, confirmed: true })).outcome; });
  return outcome;
}

beforeEach(() => { captured.clear(); registered = []; });
afterEach(cleanup);

describe('Layer menu rows that cannot act', () => {
  it('names the rotation for both Crop Layer rows', () => {
    show([raster('turned', { rotation: Math.PI / 6 })], 'turned', true);
    const reason = "Rotated layers can't be cropped; reset the rotation first";
    expectRefused('Crop Layer to Canvas', 'editor.layer.crop-layer-to-canvas', reason);
    expectRefused('Crop Layer to Selection', 'editor.layer.crop-layer-to-selection', reason);
  });

  it('says when the layer is outside or already inside the canvas', () => {
    show([raster('outside', { offset: { x: 150, y: 0 } })], 'outside');
    expectRefused('Crop Layer to Canvas', 'editor.layer.crop-layer-to-canvas', 'The layer is outside the canvas');
    cleanup();
    show([raster('inside', { offset: { x: 5, y: 5 } })], 'inside');
    expectRefused('Crop Layer to Canvas', 'editor.layer.crop-layer-to-canvas', 'The layer is already inside the canvas');
  });

  it('judges each crop target on its own bounds', () => {
    show([raster('inside', { offset: { x: 5, y: 5 } })], 'inside', true);
    expect(row('Crop Layer to Canvas').disabled).toBe(true);
    expect(row('Crop Layer to Selection').disabled).toBe(false);
    cleanup();
    show([raster('small', { offset: { x: 32, y: 22 }, size: { w: 10, h: 10 }, sourceSize: { w: 10, h: 10 } })], 'small', true);
    expectRefused('Crop Layer to Selection', 'editor.layer.crop-layer-to-selection', "The layer is already inside the selection's bounds");
  });

  it('keeps Crop Layer available where it trims something', () => {
    show([raster('flat')], 'flat', true);
    expect(row('Crop Layer to Canvas').disabled).toBe(false);
    expect(row('Crop Layer to Selection').disabled).toBe(false);
  });

  it('says when a layer is already at the end it would move toward', () => {
    const layers = [raster('bottom'), raster('middle'), raster('top')];
    show(layers, 'top');
    const top = 'Already at the top of this stack';
    expectRefused('Move Layer Up', 'editor.layer.move-layer-up', top);
    expectRefused('Move Layer to Top', 'editor.layer.move-layer-to-top', top);
    expect(row('Move Layer Down').disabled).toBe(false);
    cleanup();
    show(layers, 'bottom');
    const bottom = 'Already at the bottom of this stack';
    expectRefused('Move Layer Down', 'editor.layer.move-layer-down', bottom);
    expectRefused('Move Layer to Bottom', 'editor.layer.move-layer-to-bottom', bottom);
    expect(row('Move Layer to Top').disabled).toBe(false);
  });

  it('judges the end of the stack among the layers in the same group', () => {
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 100, height: 80 });
    show([raster('low', { parentId: 'group' }), raster('high', { parentId: 'group' }), group, raster('above')], 'high');
    expect(row('Move Layer Up')).toMatchObject({ disabled: true, disabledReason: 'Already at the top of this stack' });
    expect(row('Move Layer Down').disabled).toBe(false);
  });

  it('judges the end of the stack for the whole selection that Arrange moves', () => {
    const layers = [raster('bottom'), raster('middle'), raster('gap'), raster('top')];
    show(layers, 'top', false, ['middle', 'top']);
    expect(row('Move Layer Up').disabled).toBe(false);
    expect(row('Move Layer to Top').disabled).toBe(false);
    cleanup();
    show(layers, 'top', false, ['gap', 'top']);
    expectRefused('Move Layer Up', 'editor.layer.move-layer-up', 'Already at the top of this stack');
  });
});

describe('automation repeating a layer command', () => {
  beforeEach(() => {
    const bridge = new Proxy({}, { get: (_target, key) => (key === 'maxTextureSize' ? 4096 : () => undefined) });
    useEditorStore.getState().setResourceBridge(bridge as Parameters<ReturnType<typeof useEditorStore.getState>['setResourceBridge']>[0]);
  });
  afterEach(() => { useEditorStore.getState().setResourceBridge(null); });

  it.each([
    ['move-layer-up', 'middle'],
    ['move-layer-to-top', 'bottom'],
    ['move-layer-down', 'middle'],
    ['move-layer-to-bottom', 'top'],
    ['crop-layer-to-canvas', 'middle'],
    // Never disabled for being satisfied: the outcome the others have to match.
    ['fit-layer-to-canvas', 'middle'],
  ])('%s edits once, then resolves without editing', async (name, active) => {
    show([raster('bottom'), raster('middle'), raster('top')], active);
    const before = undoLength();
    expect(await run(name)).toBe('completed');
    expect(undoLength()).toBe(before + 1);
    expect(await run(name)).toBe('unverified');
    expect(undoLength()).toBe(before + 1);
  });

  it('still needs confirmation for a satisfied destructive command', async () => {
    show([raster('inside', { offset: { x: 5, y: 5 } })], 'inside');
    await expect(executor.runEditorCommand({ id: 'editor.layer.crop-layer-to-canvas' })).rejects.toMatchObject({ code: 'confirmation-required' });
  });

  it.each([
    ['rotated', { rotation: 0.5 }],
    ['outside', { offset: { x: 500, y: 0 } }],
  ] as Array<[string, Partial<Layer>]>)('refuses to crop a layer that is %s', async (_name, overrides) => {
    show([raster('layer', overrides)], 'layer');
    await expect(run('crop-layer-to-canvas')).rejects.toMatchObject({ code: 'command-disabled' });
  });

  it('refuses a satisfied command while the Project Hub covers the editor', async () => {
    show([raster('only')], 'only');
    act(() => useEditorStore.setState({ hubOpen: true }));
    await expect(run('move-layer-up')).rejects.toMatchObject({ code: 'command-disabled' });
  });
});
