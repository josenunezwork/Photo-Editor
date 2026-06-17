import { useEffect, useState } from 'react';

import { Box } from 'lucide-react';

import type { ExportFormat } from '@/lib/export/encode';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import { Dropdown, type DropdownItem } from '@/ui/primitives';
import { Dialog, NumberInput, Select, Slider } from '@/ui/primitives';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { useEditorStore, type NewDocumentFill } from '@/state/editorStore';

export function MenuBar() {
  const actions = useCanvasActions();
  const document = useEditorStore((state) => state.document);
  const dirty = useEditorStore((state) => state.dirty);
  const recentFiles = useEditorStore((state) => state.recentFiles);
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
  const clearHistory = useEditorStore((state) => state.clearHistory);
  const [newDialogOpen, setNewDialogOpen] = useState(false);
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const [newWidth, setNewWidth] = useState(1600);
  const [newHeight, setNewHeight] = useState(1000);
  const [newDpi, setNewDpi] = useState(72);
  const [fill, setFill] = useState<NewDocumentFill>('transparent');
  const [exportFormat, setExportFormat] = useState<ExportFormat>('png');
  const [exportQuality, setExportQuality] = useState(0.92);
  const hasDocument = document !== null;
  const hasActiveRasterLayer = document?.layers.some((layer) => layer.id === document.activeLayerId && layer.type === 'raster') ?? false;
  const undoLabel = history.undoStack[history.undoStack.length - 1]?.label ?? null;
  const redoLabel = history.redoStack[history.redoStack.length - 1]?.label ?? null;
  const recentItems: DropdownItem[] = recentFiles.length === 0
    ? [{ label: 'No recent files', disabled: true }]
    : [
        { label: 'Recent files require re-picking', disabled: true },
        ...recentFiles.map((entry): DropdownItem => ({
          label: entry.name,
          disabled: true,
        })),
      ];
  const addEffectItem = (label: string, type: AdjustmentOpType): DropdownItem => ({
    label,
    disabled: !hasActiveRasterLayer,
    onSelect: () => addEffectToActiveLayer(type),
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || !event.shiftKey || event.key.toLowerCase() !== 'e') {
        return;
      }

      if (document) {
        setExportDialogOpen(true);
      }

      event.preventDefault();
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [document]);

  const menus: Array<{ label: string; items: DropdownItem[] }> = [
    {
      label: 'File',
      items: [
        { label: 'New...', shortcut: 'Cmd+N', onSelect: () => setNewDialogOpen(true) },
        { label: 'Open...', shortcut: 'Cmd+O', onSelect: () => void actions?.openFilePicker() },
        { label: 'Place / Open as Layer...', disabled: !hasDocument, onSelect: () => actions?.placeFilePicker() },
        { label: 'Try Sample', onSelect: () => void actions?.createSample() },
        { label: 'Open Recent', disabled: true },
        ...recentItems,
        { label: '-' },
        { label: 'Save Project', shortcut: 'Cmd+S', disabled: !hasDocument, onSelect: () => void actions?.saveProject() },
        { label: 'Save Project As...', disabled: !hasDocument, onSelect: () => void actions?.saveProject() },
        { label: 'Quick Export PNG', disabled: !hasDocument, onSelect: () => void actions?.quickExportPng() },
        { label: 'Export As...', shortcut: 'Shift+Cmd+E', disabled: !hasDocument, onSelect: () => setExportDialogOpen(true) },
      ],
    },
    {
      label: 'Edit',
      items: [
        { label: undoLabel ? `Undo ${undoLabel}` : 'Undo', shortcut: 'Cmd+Z', disabled: history.undoStack.length === 0, onSelect: undo },
        { label: redoLabel ? `Redo ${redoLabel}` : 'Redo', shortcut: 'Shift+Cmd+Z', disabled: history.redoStack.length === 0, onSelect: redo },
        { label: 'Step Backward', disabled: history.undoStack.length === 0, onSelect: undo },
        { label: 'Step Forward', disabled: history.redoStack.length === 0, onSelect: redo },
        { label: 'Clear History', disabled: history.undoStack.length === 0 && history.redoStack.length === 0, onSelect: clearHistory },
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
    void actions?.createNewDocument({ width: newWidth, height: newHeight, dpi: newDpi, fill });
    setNewDialogOpen(false);
  };

  const submitExport = () => {
    void actions?.exportComposite({ format: exportFormat, quality: exportQuality });
    setExportDialogOpen(false);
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
            <div className="text-[10px] text-muted">M5 Project I/O</div>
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
          {document ? `${dirty ? '* ' : ''}${document.name} @ ${Math.round(viewport.zoom * 100)}%` : 'No document'}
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
          <div className="grid grid-cols-3 gap-2">
            {[
              { label: 'HD', width: 1920, height: 1080 },
              { label: 'Print', width: 2550, height: 3300 },
              { label: 'Square', width: 2048, height: 2048 },
            ].map((preset) => (
              <button
                className="focus-ring h-8 rounded border border-border bg-input text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                key={preset.label}
                onClick={() => {
                  setNewWidth(preset.width);
                  setNewHeight(preset.height);
                }}
                type="button"
              >
                {preset.label}
              </button>
            ))}
          </div>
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
          <NumberInput
            label="DPI"
            min={1}
            max={1200}
            onChange={(event) => setNewDpi(Math.max(1, Number(event.currentTarget.value)))}
            value={newDpi}
          />
          <div className="grid grid-cols-[72px_1fr] items-center gap-2">
            <span className="text-[11px] text-muted">Fill</span>
            <Select
              label="Document fill"
              onChange={(value) => {
                if (value === 'white' || value === 'foreground' || value === 'background') {
                  setFill(value);
                } else {
                  setFill('transparent');
                }
              }}
              options={[
                { value: 'transparent', label: 'Transparent' },
                { value: 'white', label: 'White' },
                { value: 'foreground', label: 'Foreground' },
                { value: 'background', label: 'Background' },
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
      <Dialog open={exportDialogOpen} onOpenChange={setExportDialogOpen} title="Export As">
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            submitExport();
          }}
        >
          <div className="grid grid-cols-[88px_1fr] items-center gap-2">
            <span className="text-[11px] text-muted">Format</span>
            <Select
              label="Export format"
              onChange={(value) => {
                if (value === 'jpeg' || value === 'webp') {
                  setExportFormat(value);
                } else {
                  setExportFormat('png');
                }
              }}
              options={[
                { value: 'png', label: 'PNG' },
                { value: 'jpeg', label: 'JPEG' },
                { value: 'webp', label: 'WebP' },
              ]}
              value={exportFormat}
            />
          </div>
          {exportFormat !== 'png' ? (
            <div className="grid grid-cols-[88px_1fr_44px] items-center gap-2">
              <span className="text-[11px] text-muted">Quality</span>
              <Slider
                label="Export quality"
                min={1}
                max={100}
                onChange={(value) => setExportQuality(value / 100)}
                value={Math.round(exportQuality * 100)}
              />
              <span className="numeric text-right text-[11px] text-secondary">{Math.round(exportQuality * 100)}%</span>
            </div>
          ) : null}
          <div className="rounded border border-border bg-input px-3 py-2 text-[12px] text-secondary">
            <div className="flex items-center justify-between">
              <span>Dimensions</span>
              <span className="numeric text-primary">
                {document ? document.width.toString() + ' x ' + document.height.toString() + ' px' : '-'}
              </span>
            </div>
            {exportFormat === 'jpeg' ? (
              <div className="mt-2 border-t border-border pt-2 text-[11px] text-muted">
                JPEG has no alpha channel; transparent pixels export on a white matte.
              </div>
            ) : null}
          </div>
          <div className="flex justify-end gap-2 border-t border-border pt-3">
            <button
              className="focus-ring h-8 rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
              onClick={() => setExportDialogOpen(false)}
              type="button"
            >
              Cancel
            </button>
            <button
              className="focus-ring h-8 rounded border border-accent-muted bg-accent-muted px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-accent hover:text-white"
              disabled={!document}
              type="submit"
            >
              Export
            </button>
          </div>
        </form>
      </Dialog>
    </>
  );
}
