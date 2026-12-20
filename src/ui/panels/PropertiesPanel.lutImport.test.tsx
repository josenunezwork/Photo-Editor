// @vitest-environment jsdom
import { useLayoutEffect } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_INSPECTOR_DISCLOSURE_PREFS,
  persistInspectorDisclosurePrefs,
} from '@/lib/shell/panelDock';
import { useEditorStore } from '@/state/editorStore';
import {
  CanvasActionsProvider,
  useCanvasActionsRegistry,
  type CanvasActions,
} from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

import { PropertiesPanel } from './PropertiesPanel';
import {
  LUT_IMPORT_ACTION_LABEL,
  LUT_IMPORT_FAILED,
  LUT_IMPORT_INPUT_LABEL,
} from './properties/addPickerCopy';

const VALID_CUBE_TEXT = [
  'TITLE "Warm Studio"',
  'LUT_3D_SIZE 2',
  '0 0 0',
  '1 0 0',
  '0 1 0',
  '1 1 0',
  '0 0 1',
  '1 0 1',
  '0 1 1',
  '1 1 1',
].join('\n');

function makeCubeFile(name: string, contents: string): File {
  const file = new File([contents], name, { type: 'text/plain' });
  Object.defineProperty(file, 'text', { configurable: true, value: async () => contents });
  return file;
}

function ToastFixture({ showToast }: { showToast: CanvasActions['showToast'] }) {
  const { setActions } = useCanvasActionsRegistry();
  useLayoutEffect(() => {
    setActions({ showToast } as CanvasActions);
  }, [setActions, showToast]);
  return null;
}

function renderInspector(showToast: CanvasActions['showToast']) {
  useEditorStore.getState().newDocument(160, 90, 'white');
  useEditorStore.getState().clearHistory();
  render(
    <CanvasActionsProvider>
      <ToastFixture showToast={showToast} />
      <TooltipProvider>
        <PropertiesPanel />
      </TooltipProvider>
    </CanvasActionsProvider>,
  );
  const effects = globalThis.document.querySelector('[data-inspector-primary="effects"]');
  if (!(effects instanceof HTMLElement)) throw new Error('Expected effects section');
  return { effects };
}

function activeEffects() {
  const doc = useEditorStore.getState().document!;
  return doc.layers.find((layer) => layer.id === doc.activeLayerId)!.effects;
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  persistInspectorDisclosurePrefs(DEFAULT_INSPECTOR_DISCLOSURE_PREFS);
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: () => undefined });
  useEditorStore.getState().setDocument(null);
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Inspector 3D LUT import', () => {
  it('still imports the chosen .cube file when the Add popover closes before change fires', async () => {
    const showToast = vi.fn();
    const { effects } = renderInspector(showToast);

    const addButton = within(effects).getByRole('button', { name: 'Add' });
    fireEvent.click(addButton);
    expect(screen.getByRole('button', { name: LUT_IMPORT_ACTION_LABEL })).toBeTruthy();

    const fileInput = within(effects).getByLabelText(LUT_IMPORT_INPUT_LABEL) as HTMLInputElement;

    // Close the Add popover (simulating blur while the OS file dialog is open).
    fireEvent.click(addButton);
    expect(screen.queryByRole('button', { name: LUT_IMPORT_ACTION_LABEL })).toBeNull();
    expect(fileInput.isConnected).toBe(true);

    const file = makeCubeFile('warm.cube', VALID_CUBE_TEXT);
    fireEvent.change(fileInput, { target: { files: [file] } });

    await waitFor(() => {
      expect(activeEffects().map((node) => node.type)).toEqual(['3d-lut']);
      expect(useEditorStore.getState().selectedEffectId).toBe(activeEffects()[0]?.id);
      expect(showToast.mock.calls[0]?.slice(0, 2)).toEqual(['Imported 3D LUT.', 'success']);
    });
  });

  it('closes the Add popover and selects the newly imported 3D LUT node on success', async () => {
    const showToast = vi.fn();
    const { effects } = renderInspector(showToast);

    fireEvent.click(within(effects).getByRole('button', { name: 'Add' }));
    expect(screen.getByRole('button', { name: LUT_IMPORT_ACTION_LABEL })).toBeTruthy();

    const fileInput = within(effects).getByLabelText(LUT_IMPORT_INPUT_LABEL) as HTMLInputElement;
    const file = makeCubeFile('warm.cube', VALID_CUBE_TEXT);
    fireEvent.change(fileInput, { target: { files: [file] } });

    await waitFor(() => {
      expect(activeEffects().map((node) => node.type)).toEqual(['3d-lut']);
      expect(useEditorStore.getState().selectedEffectId).toBe(activeEffects()[0]?.id);
      expect(screen.queryByRole('button', { name: LUT_IMPORT_ACTION_LABEL })).toBeNull();
    });
  });

  it.each([
    {
      name: '1d.cube',
      contents: 'LUT_1D_SIZE 32\n0 0 0\n',
      expected: '1D LUTs are not supported. Your photo is unchanged.',
    },
    {
      name: 'size65.cube',
      contents: 'LUT_3D_SIZE 65\n0 0 0\n',
      expected: 'LUT_3D_SIZE must be between 2 and 32. Your photo is unchanged.',
    },
  ])('surfaces the specific rejection reason for $name instead of the generic fallback', async ({ name, contents, expected }) => {
    const showToast = vi.fn();
    const { effects } = renderInspector(showToast);

    const fileInput = within(effects).getByLabelText(LUT_IMPORT_INPUT_LABEL) as HTMLInputElement;
    const file = makeCubeFile(name, contents);
    fireEvent.change(fileInput, { target: { files: [file] } });

    await waitFor(() => expect(showToast).toHaveBeenCalledWith(expected, 'error'));
    expect(showToast).not.toHaveBeenCalledWith(LUT_IMPORT_FAILED, 'error');
    expect(activeEffects()).toEqual([]);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
});
