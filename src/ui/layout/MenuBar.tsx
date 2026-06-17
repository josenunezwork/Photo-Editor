import { useState } from 'react';

import { Box } from 'lucide-react';

import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import { Dropdown, type DropdownItem } from '@/ui/primitives';
import { Dialog, NumberInput, Select } from '@/ui/primitives';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { useEditorStore, type NewDocumentFill } from '@/state/editorStore';

export function MenuBar() {
  const actions = useCanvasActions();
  const document = useEditorStore((state) => state.document);
  const viewport = useEditorStore((state) => state.viewport);
  const undo = useEditorStore((state) => state.undo);
  const redo = useEditorStore((state) => state.redo);
  const history = useEditorStore((state) => state.history);
  const addLayer = useEditorStore((state) => state.addLayer);
  const duplicateActiveLayer = useEditorStore((state) => state.duplicateActiveLayer);
  const addLayerMask = useEditorStore((state) => state.addLayerMask);
  const addEffectToActiveLayer = useEditorStore((state) => state.addEffectToActiveLayer);
  const setActiveTool = useEditorStore((state) => state.setActiveTool);
  const selectAll = useEditorStore((state) => state.selectAll);
  const selectNone = useEditorStore((state) => state.selectNone);
  const invertSelection = useEditorStore((state) => state.invertSelection);
  const featherSelection = useEditorStore((state) => state.featherActiveSelection);
  const growSelection = useEditorStore((state) => state.growActiveSelection);
  const shrinkSelection = useEditorStore((state) => state.shrinkActiveSelection);
  const borderSelection = useEditorStore((state) => state.borderActiveSelection);
  const [newDialogOpen, setNewDialogOpen] = useState(false);
  const [newWidth, setNewWidth] = useState(1600);
  const [newHeight, setNewHeight] = useState(1000);
  const [fill, setFill] = useState<NewDocumentFill>('transparent');
  const hasDocument = document !== null;
  const hasActiveRasterLayer = document?.layers.some((layer) => layer.id === document.activeLayerId && layer.type === 'raster') ?? false;
  const addEffectItem = (label: string, type: AdjustmentOpType): DropdownItem => ({
    label,
    disabled: !hasActiveRasterLayer,
    onSelect: () => addEffectToActiveLayer(type),
  });
  const menus: Array<{ label: string; items: DropdownItem[] }> = [
    {
      label: 'File',
      items: [
        { label: 'New...', shortcut: 'Cmd+N', onSelect: () => setNewDialogOpen(true) },
        { label: 'Open...', shortcut: 'Cmd+O', onSelect: () => actions?.openFilePicker() },
        { label: 'Try Sample', onSelect: () => void actions?.createSample() },
        { label: 'Open Recent', disabled: true },
        { label: '-' },
        { label: 'Save Project', shortcut: 'Cmd+S', disabled: true },
        { label: 'Export As...', shortcut: 'Shift+Cmd+E', disabled: true },
      ],
    },
    {
      label: 'Edit',
      items: [
        { label: 'Undo', shortcut: 'Cmd+Z', disabled: history.undoStack.length === 0, onSelect: undo },
        { label: 'Redo', shortcut: 'Shift+Cmd+Z', disabled: history.redoStack.length === 0, onSelect: redo },
        { label: '-' },
        { label: 'Cut', shortcut: 'Cmd+X', disabled: true },
        { label: 'Copy', shortcut: 'Cmd+C', disabled: true },
        { label: 'Paste', shortcut: 'Cmd+V', disabled: true },
        { label: '-' },
        { label: 'Free Transform', shortcut: 'Cmd+T', disabled: !hasActiveRasterLayer, onSelect: () => setActiveTool('transform') },
        { label: '-' },
        { label: 'Preferences...', disabled: true },
      ],
    },
    {
      label: 'Image',
      items: [
        { label: 'Image Size...', disabled: true },
        { label: 'Canvas Size...', disabled: true },
        { label: 'Crop to Selection', disabled: true },
        { label: 'Rotate Canvas', disabled: true },
        { label: '-' },
        addEffectItem('Adjustments: Brightness-Contrast', 'brightness-contrast'),
        addEffectItem('Adjustments: Levels', 'levels'),
        addEffectItem('Adjustments: Curves', 'curves'),
        addEffectItem('Adjustments: Exposure', 'exposure'),
        addEffectItem('Adjustments: Hue-Saturation', 'hue-saturation'),
        addEffectItem('Adjustments: Color Balance', 'color-balance'),
        addEffectItem('Adjustments: Threshold', 'threshold'),
        addEffectItem('Adjustments: Posterize', 'posterize'),
        addEffectItem('Adjustments: Invert', 'invert-perceptual'),
      ],
    },
    {
      label: 'Layer',
      items: [
        { label: 'New Layer...', shortcut: 'Shift+Cmd+N', disabled: !hasDocument, onSelect: addLayer },
        { label: 'Duplicate Layer', shortcut: 'Cmd+J', disabled: !hasDocument, onSelect: duplicateActiveLayer },
        { label: 'Add Layer Mask', disabled: !hasDocument, onSelect: () => addLayerMask('white') },
        { label: '-' },
        { label: 'Merge Down', shortcut: 'Cmd+E', disabled: true },
      ],
    },
    {
      label: 'Select',
      items: [
        { label: 'All', shortcut: 'Cmd+A', disabled: !hasDocument, onSelect: selectAll },
        { label: 'None', shortcut: 'Cmd+D', disabled: !hasDocument, onSelect: selectNone },
        { label: 'Invert', shortcut: 'Shift+Cmd+I', disabled: !hasDocument, onSelect: invertSelection },
        { label: '-' },
        { label: 'Feather 12 px', disabled: !document?.selection, onSelect: () => featherSelection(12) },
        { label: 'Grow 8 px', disabled: !document?.selection, onSelect: () => growSelection(8) },
        { label: 'Shrink 8 px', disabled: !document?.selection, onSelect: () => shrinkSelection(8) },
        { label: 'Border 6 px', disabled: !document?.selection, onSelect: () => borderSelection(6) },
      ],
    },
    {
      label: 'Filter',
      items: [
        addEffectItem('Gaussian Blur...', 'gaussian-blur'),
        addEffectItem('Unsharp Mask...', 'unsharp-mask'),
        addEffectItem('Sharpen...', 'sharpen'),
        addEffectItem('Pixelize...', 'pixelize'),
        addEffectItem('RGB Noise...', 'noise-rgb'),
        addEffectItem('HSV Noise...', 'noise-hsv'),
      ],
    },
    {
      label: 'View',
      items: [
        { label: 'Fit on Screen', shortcut: 'Cmd+0', disabled: !hasDocument, onSelect: () => actions?.fitToWindow() },
        { label: 'Actual Size', shortcut: 'Cmd+1', disabled: !hasDocument, onSelect: () => actions?.actualSize() },
        { label: '-' },
        { label: 'Show Rulers', shortcut: 'Cmd+R', disabled: true },
      ],
    },
    {
      label: 'Window',
      items: [
        { label: 'Layers', disabled: true },
        { label: 'Properties', disabled: true },
        { label: 'History', disabled: true },
        { label: 'Color', disabled: true },
      ],
    },
    {
      label: 'Help',
      items: [
        { label: 'Keyboard Shortcuts', disabled: true },
        { label: 'About GIMPshop Web', disabled: true },
      ],
    },
  ];

  const submitNewDocument = () => {
    actions?.createNewDocument({ width: newWidth, height: newHeight, fill });
    setNewDialogOpen(false);
  };

  return (
    <>
      <header className="flex h-topbar items-center border-b border-strong bg-app">
        <div className="flex h-full w-[172px] items-center gap-2 border-r border-border px-3">
          <div className="grid h-6 w-6 place-items-center rounded border border-accent-muted bg-accent-muted text-accent-hover">
            <Box aria-hidden="true" className="h-4 w-4" />
          </div>
          <div className="leading-none">
            <div className="text-[13px] font-semibold tracking-normal text-primary">GIMPshop Web</div>
            <div className="text-[10px] text-muted">M4 Tools</div>
          </div>
        </div>
        <nav className="flex h-full items-center px-1" aria-label="Application menus">
          {menus.map((menu) => (
            <Dropdown
              items={menu.items}
              key={menu.label}
              trigger={
                <button
                  className="focus-ring h-7 rounded px-2.5 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary data-[state=open]:bg-active data-[state=open]:text-primary"
                  type="button"
                >
                  {menu.label}
                </button>
              }
            />
          ))}
        </nav>
        <div className="numeric ml-auto flex h-full items-center border-l border-border px-3 text-[11px] text-muted">
          {document ? `${document.name} @ ${Math.round(viewport.zoom * 100)}%` : 'No document'}
        </div>
      </header>
      <Dialog open={newDialogOpen} onOpenChange={setNewDialogOpen} title="New Document">
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            submitNewDocument();
          }}
        >
          <div className="grid grid-cols-2 gap-3">
            <NumberInput
              label="W"
              min={1}
              max={16384}
              onChange={(event) => setNewWidth(Math.max(1, Number(event.currentTarget.value)))}
              value={newWidth}
            />
            <NumberInput
              label="H"
              min={1}
              max={16384}
              onChange={(event) => setNewHeight(Math.max(1, Number(event.currentTarget.value)))}
              value={newHeight}
            />
          </div>
          <div className="grid grid-cols-[72px_1fr] items-center gap-2">
            <span className="text-[11px] text-muted">Fill</span>
            <Select
              label="Document fill"
              onChange={(value) => setFill(value === 'white' ? 'white' : 'transparent')}
              options={[
                { value: 'transparent', label: 'Transparent' },
                { value: 'white', label: 'White' },
              ]}
              value={fill}
            />
          </div>
          <div className="flex justify-end gap-2 border-t border-border pt-3">
            <button
              className="focus-ring h-8 rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
              onClick={() => setNewDialogOpen(false)}
              type="button"
            >
              Cancel
            </button>
            <button
              className="focus-ring h-8 rounded border border-accent-muted bg-accent-muted px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-accent hover:text-white"
              type="submit"
            >
              Create
            </button>
          </div>
        </form>
      </Dialog>
    </>
  );
}
