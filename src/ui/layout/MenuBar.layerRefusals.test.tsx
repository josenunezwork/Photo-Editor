// @vitest-environment jsdom
// Rows whose store action would return early must be disabled and say why, in the menu and in the command list
// that the palette and automation both read.
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface Row { label: string; children?: Row[]; disabled?: boolean; disabledReason?: string }
type Commands = Parameters<typeof prepareEditorCommandExecution>[0];

const captured = new Map<string, Row[]>();
let registered: Commands = [];

vi.mock('@/ui/primitives', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/primitives')>()),
  Dropdown: ({ items, trigger }: { items: Row[]; trigger: { props?: { children?: unknown } } }) => {
    captured.set(String(trigger.props?.children), items);
    return null;
  },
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
vi.mock('@/ui/layout/CommandPalette', () => ({ CommandPalette: () => null }));
vi.mock('@/ui/hosted/HostedAccessGate', () => ({ HostedAccountButton: () => null }));
vi.mock('@/ui/canvas/overlay/ContextualActionBar', () => ({ CONTEXTUAL_ACTION_BAR_PORTAL_ID: 'test-contextual-actions', ContextualActionBar: () => null }));

import { prepareEditorCommandExecution } from '@/lib/automation/recipe/editorCommands';
import { createDocument } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';

import { MenuBar } from './MenuBar';

const raster = (id: string, overrides: Partial<Layer> = {}): Layer => ({
  ...createRasterLayer({ id, name: id, width: 80, height: 60, offset: { x: -10, y: -5 } }), ...overrides,
});

function show(layers: Layer[], activeLayerId: string, selected = false): void {
  const data = new Float32Array(100 * 80);
  for (let y = 20; y < 50; y += 1) data.fill(1, y * 100 + 30, y * 100 + 50);
  const base = createDocument({ name: 'Rows', width: 100, height: 80, layers, activeLayerId });
  const document = selected ? { ...base, selection: createSelectionFromMask(100, 80, data) } : base;
  useEditorStore.setState({ document, activeLayerId, experienceMode: 'pro', hubOpen: false, showPanels: true });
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
  const prepared = prepareEditorCommandExecution(registered, { id, confirmed: true });
  expect(prepared.refusals, id).toContain('command-disabled');
  expect(prepared.errors, id).toContain(reason);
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
});
