import { useCallback, useEffect, useMemo, useState } from 'react';

import { Box } from 'lucide-react';

import type { ExportFormat } from '@/lib/export/encode';
import { SHORTCUTS, TOOL_SHORTCUTS, useGlobalKeymap } from '@/lib/keymap';
import { opDefinitionsByCategory, type OpCategory } from '@/engine/ops/registry';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Dialog, Dropdown, NumberInput, Select, Slider, type DropdownItem } from '@/ui/primitives';
import { useEditorStore, type MaskFill, type NewDocumentFill, type PanelId } from '@/state/editorStore';

const panelLabels: Record<PanelId, string> = {
  layers: 'Layers',
  properties: 'Properties',
  history: 'History',
  color: 'Color',
};

export function MenuBar() {
  const actions = useCanvasActions();
  const document = useEditorStore((state) => state.document);
  const dirty = useEditorStore((state) => state.dirty);
  const recentFiles = useEditorStore((state) => state.recentFiles);
  const viewport = useEditorStore((state) => state.viewport);
  const history = useEditorStore((state) => state.history);
  const collapsedPanels = useEditorStore((state) => state.collapsedPanels);
  const showRulers = useEditorStore((state) => state.showRulers);
  const showPanels = useEditorStore((state) => state.showPanels);
  const undo = useEditorStore((state) => state.undo);
  const redo = useEditorStore((state) => state.redo);
  const addLayer = useEditorStore((state) => state.addLayer);
  const addGroup = useEditorStore((state) => state.addGroup);
  const duplicateActiveLayer = useEditorStore((state) => state.duplicateActiveLayer);
  const deleteActiveLayer = useEditorStore((state) => state.deleteActiveLayer);
  const moveActiveLayer = useEditorStore((state) => state.moveActiveLayer);
  const addLayerMask = useEditorStore((state) => state.addLayerMask);
  const deleteLayerMask = useEditorStore((state) => state.deleteLayerMask);
  const toggleLayerMaskEnabled = useEditorStore((state) => state.toggleLayerMaskEnabled);
  const applyLayerMask = useEditorStore((state) => state.applyLayerMask);
  const groupActiveLayer = useEditorStore((state) => state.groupActiveLayer);
  const ungroupLayer = useEditorStore((state) => state.ungroupLayer);
  const addEffectToActiveLayer = useEditorStore((state) => state.addEffectToActiveLayer);
  const addAdjustmentLayer = useEditorStore((state) => state.addAdjustmentLayer);
  const applyAutoLevels = useEditorStore((state) => state.applyAutoLevels);
  const applyAutoColor = useEditorStore((state) => state.applyAutoColor);
  const applyAutoContrast = useEditorStore((state) => state.applyAutoContrast);
  const applyAutoWhiteBalance = useEditorStore((state) => state.applyAutoWhiteBalance);
  const flipDocument = useEditorStore((state) => state.flipDocument);
  const rotateDocument = useEditorStore((state) => state.rotateDocument);
  const addTextLayer = useEditorStore((state) => state.addTextLayer);
  const setActiveTool = useEditorStore((state) => state.setActiveTool);
  const selectAll = useEditorStore((state) => state.selectAll);
  const selectNone = useEditorStore((state) => state.selectNone);
  const invertSelection = useEditorStore((state) => state.invertSelection);
  const featherSelection = useEditorStore((state) => state.featherActiveSelection);
  const growSelection = useEditorStore((state) => state.growActiveSelection);
  const shrinkSelection = useEditorStore((state) => state.shrinkActiveSelection);
  const borderSelection = useEditorStore((state) => state.borderActiveSelection);
  const clearHistory = useEditorStore((state) => state.clearHistory);
  const toggleRulers = useEditorStore((state) => state.toggleRulers);
  const togglePanels = useEditorStore((state) => state.togglePanels);
  const togglePanel = useEditorStore((state) => state.togglePanel);

  const [newDialogOpen, setNewDialogOpen] = useState(false);
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const [canvasDialogOpen, setCanvasDialogOpen] = useState(false);
  const [scaleDialogOpen, setScaleDialogOpen] = useState(false);
  const [aboutDialogOpen, setAboutDialogOpen] = useState(false);
  const [shortcutsDialogOpen, setShortcutsDialogOpen] = useState(false);
  const [newWidth, setNewWidth] = useState(1600);
  const [newHeight, setNewHeight] = useState(1000);
  const [newDpi, setNewDpi] = useState(72);
  const [canvasWidth, setCanvasWidth] = useState(1600);
  const [canvasHeight, setCanvasHeight] = useState(1000);
  const [scaleWidth, setScaleWidth] = useState(1600);
  const [scaleHeight, setScaleHeight] = useState(1000);
  const [fill, setFill] = useState<NewDocumentFill>('transparent');
  const [exportFormat, setExportFormat] = useState<ExportFormat>('png');
  const [exportQuality, setExportQuality] = useState(0.92);
  const [exportScale, setExportScale] = useState(1);
  const [exportBackground, setExportBackground] = useState<'transparent' | 'white' | 'black'>('transparent');

  const hasDocument = document !== null;
  const activeLayer = document?.layers.find((layer) => layer.id === document.activeLayerId) ?? null;
  const activeLayerIndex = activeLayer && document ? document.layers.findIndex((layer) => layer.id === activeLayer.id) : -1;
  const lowerLayer = activeLayer && document
    ? document.layers
        .slice(0, activeLayerIndex)
        .map((layer, index) => ({ layer, index }))
        .reverse()
        .find((entry) => entry.layer.parentId === activeLayer.parentId)?.layer ?? null
    : null;
  const hasActiveLayer = activeLayer !== null;
  const canAddEffect = activeLayer !== null && activeLayer.type !== 'group';
  const canMergeDown = activeLayer !== null && lowerLayer !== null && activeLayer.type !== 'group' && lowerLayer.type !== 'group';
  const canApplyMask = activeLayer !== null && activeLayer.hasMask && activeLayer.type === 'raster';
  const hasSelection = Boolean(document?.selection?.bounds);
  const undoLabel = history.undoStack[history.undoStack.length - 1]?.label ?? null;
  const redoLabel = history.redoStack[history.redoStack.length - 1]?.label ?? null;

  useEffect(() => {
    if (!document) {
      return;
    }

    setCanvasWidth(document.width);
    setCanvasHeight(document.height);
    setScaleWidth(document.width);
    setScaleHeight(document.height);
  }, [document]);

  const openNewDialog = useCallback(() => setNewDialogOpen(true), []);
  const openExportDialog = useCallback(() => {
    if (useEditorStore.getState().document) {
      setExportScale(1);
      setExportBackground('transparent');
      setExportDialogOpen(true);
    }
  }, []);
  const dialogActions = useMemo(
    () => ({
      openNewDocument: openNewDialog,
      openExport: openExportDialog,
    }),
    [openExportDialog, openNewDialog],
  );

  useGlobalKeymap(actions, dialogActions);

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
    disabled: !canAddEffect,
    onSelect: () => addEffectToActiveLayer(type),
  });

  const addAdjustmentLayerItem = (label: string, type: AdjustmentOpType): DropdownItem => ({
    label,
    disabled: !hasDocument,
    onSelect: () => addAdjustmentLayer(type),
  });

  const opItemsForCategories = (categories: OpCategory[]): DropdownItem[] => {
    const groups = opDefinitionsByCategory().filter((group) => categories.includes(group.category) && group.ops.length > 0);
    const items: DropdownItem[] = [];

    groups.forEach((group, index) => {
      if (index > 0) {
        items.push({ label: '-' });
      }

      for (const op of group.ops) {
        items.push(addEffectItem(op.label, op.type));
      }
    });

    return items;
  };

  const maskItem = (label: string, fillMode: MaskFill): DropdownItem => ({
    label,
    disabled: !hasActiveLayer,
    onSelect: () => addLayerMask(fillMode),
  });

  const panelItem = (panel: PanelId): DropdownItem => ({
    label: (collapsedPanels[panel] ? 'Show ' : 'Hide ') + panelLabels[panel] + ' Panel',
    onSelect: () => togglePanel(panel),
  });

  const menus: Array<{ label: string; items: DropdownItem[] }> = [
    {
      label: 'File',
      items: [
        { label: 'New...', shortcut: SHORTCUTS.newDocument, onSelect: openNewDialog },
        { label: 'Open...', shortcut: SHORTCUTS.open, onSelect: () => void actions?.openFilePicker() },
        { label: 'Place as Layer...', disabled: !hasDocument, onSelect: () => actions?.placeFilePicker() },
        { label: 'Try Sample', onSelect: () => void actions?.createSample() },
        { label: 'Open Recent', disabled: true },
        ...recentItems,
        { label: '-' },
        { label: 'Save Project', shortcut: SHORTCUTS.save, disabled: !hasDocument, onSelect: () => void actions?.saveProject() },
        { label: 'Save Project As...', disabled: !hasDocument, onSelect: () => void actions?.saveProject() },
        { label: 'Quick Export PNG', disabled: !hasDocument, onSelect: () => void actions?.quickExportPng() },
        { label: 'Export As...', shortcut: SHORTCUTS.export, disabled: !hasDocument, onSelect: openExportDialog },
        { label: 'Copy to Clipboard', disabled: !hasDocument, onSelect: () => void actions?.copyCompositeToClipboard() },
      ],
    },
    {
      label: 'Edit',
      items: [
        { label: undoLabel ? 'Undo ' + undoLabel : 'Undo', shortcut: SHORTCUTS.undo, disabled: history.undoStack.length === 0, onSelect: undo },
        { label: redoLabel ? 'Redo ' + redoLabel : 'Redo', shortcut: SHORTCUTS.redo, disabled: history.redoStack.length === 0, onSelect: redo },
        { label: 'Step Backward', disabled: history.undoStack.length === 0, onSelect: undo },
        { label: 'Step Forward', shortcut: SHORTCUTS.redoAlt, disabled: history.redoStack.length === 0, onSelect: redo },
        { label: 'Clear History', disabled: history.undoStack.length === 0 && history.redoStack.length === 0, onSelect: clearHistory },
        { label: '-' },
        { label: 'Cut', shortcut: 'Cmd+X', disabled: true },
        { label: 'Copy', shortcut: 'Cmd+C', disabled: true },
        { label: 'Paste / Place Image', shortcut: 'Cmd+V', disabled: true },
        { label: '-' },
        { label: 'Free Transform', shortcut: TOOL_SHORTCUTS.transform, disabled: !hasActiveLayer, onSelect: () => setActiveTool('transform') },
        { label: '-' },
        { label: 'Preferences...', disabled: true },
      ],
    },
    {
      label: 'Image',
      items: [
        { label: 'Auto Levels', disabled: !canAddEffect, onSelect: applyAutoLevels },
        { label: 'Auto Color', disabled: !canAddEffect, onSelect: applyAutoColor },
        { label: 'Auto Contrast', disabled: !canAddEffect, onSelect: applyAutoContrast },
        { label: 'Auto White Balance', disabled: !canAddEffect, onSelect: applyAutoWhiteBalance },
        { label: '-' },
        { label: 'Image Size...', disabled: !hasDocument, onSelect: () => setScaleDialogOpen(true) },
        { label: 'Canvas Size...', disabled: !hasDocument, onSelect: () => setCanvasDialogOpen(true) },
        { label: 'Flip Horizontal', disabled: !hasDocument, onSelect: () => flipDocument('horizontal') },
        { label: 'Flip Vertical', disabled: !hasDocument, onSelect: () => flipDocument('vertical') },
        { label: 'Rotate 90° CW', disabled: !hasDocument, onSelect: () => rotateDocument(true) },
        { label: 'Rotate 90° CCW', disabled: !hasDocument, onSelect: () => rotateDocument(false) },
        { label: 'Crop to Selection', disabled: !hasSelection, onSelect: () => actions?.cropToSelection() },
        { label: 'Flatten Image', disabled: !hasDocument, onSelect: () => actions?.flattenImage() },
        { label: '-' },
        ...opItemsForCategories(['Tone', 'Color']),
      ],
    },
    {
      label: 'Layer',
      items: [
        { label: 'New Layer...', shortcut: SHORTCUTS.newLayer, disabled: !hasDocument, onSelect: addLayer },
        { label: 'New Group', disabled: !hasDocument, onSelect: addGroup },
        { label: 'Add Text Layer', disabled: !hasDocument, onSelect: addTextLayer },
        addAdjustmentLayerItem('New Curves Adjustment Layer', 'curves'),
        addAdjustmentLayerItem('New Levels Adjustment Layer', 'levels'),
        { label: 'Duplicate Layer', shortcut: SHORTCUTS.duplicateLayer, disabled: !hasActiveLayer, onSelect: duplicateActiveLayer },
        { label: 'Delete Layer', disabled: !hasActiveLayer, onSelect: deleteActiveLayer },
        { label: '-' },
        { label: 'Move Layer Up', disabled: !hasActiveLayer, onSelect: () => moveActiveLayer(1) },
        { label: 'Move Layer Down', disabled: !hasActiveLayer, onSelect: () => moveActiveLayer(-1) },
        { label: 'Group Layer', shortcut: SHORTCUTS.groupLayer, disabled: !hasActiveLayer, onSelect: groupActiveLayer },
        { label: 'Ungroup Layer', disabled: activeLayer?.type !== 'group', onSelect: () => activeLayer && ungroupLayer(activeLayer.id) },
        { label: 'Merge Down', shortcut: SHORTCUTS.mergeDown, disabled: !canMergeDown, onSelect: () => actions?.mergeDown() },
        { label: '-' },
        maskItem('Add White Layer Mask', 'white'),
        maskItem('Add Black Layer Mask', 'black'),
        maskItem('Add Mask from Selection', 'selection'),
        {
          label: activeLayer?.maskEnabled === false ? 'Enable Layer Mask' : 'Disable Layer Mask',
          disabled: !activeLayer?.hasMask,
          onSelect: () => activeLayer && toggleLayerMaskEnabled(activeLayer.id),
        },
        { label: 'Apply Layer Mask', disabled: !canApplyMask, onSelect: () => activeLayer && applyLayerMask(activeLayer.id) },
        { label: 'Delete Layer Mask', disabled: !activeLayer?.hasMask, onSelect: () => activeLayer && deleteLayerMask(activeLayer.id) },
      ],
    },
    {
      label: 'Select',
      items: [
        { label: 'All', shortcut: SHORTCUTS.selectAll, disabled: !hasDocument, onSelect: selectAll },
        { label: 'None', shortcut: SHORTCUTS.selectNone, disabled: !hasDocument, onSelect: selectNone },
        { label: 'Invert', shortcut: SHORTCUTS.selectInvert, disabled: !hasDocument, onSelect: invertSelection },
        { label: '-' },
        { label: 'Feather 12 px', disabled: !hasSelection, onSelect: () => featherSelection(12) },
        { label: 'Grow 8 px', disabled: !hasSelection, onSelect: () => growSelection(8) },
        { label: 'Shrink 8 px', disabled: !hasSelection, onSelect: () => shrinkSelection(8) },
        { label: 'Border 6 px', disabled: !hasSelection, onSelect: () => borderSelection(6) },
      ],
    },
    {
      label: 'Filter',
      items: opItemsForCategories(['Blur', 'Sharpen', 'Noise', 'Pixel', 'Stylize', 'Distort']),
    },
    {
      label: 'View',
      items: [
        { label: 'Zoom In', shortcut: SHORTCUTS.zoomIn, disabled: !hasDocument, onSelect: () => useEditorStore.getState().zoomTo(viewport.zoom * 1.2) },
        { label: 'Zoom Out', shortcut: SHORTCUTS.zoomOut, disabled: !hasDocument, onSelect: () => useEditorStore.getState().zoomTo(viewport.zoom / 1.2) },
        { label: 'Fit on Screen', shortcut: SHORTCUTS.fit, disabled: !hasDocument, onSelect: () => actions?.fitToWindow() },
        { label: 'Actual Size', shortcut: SHORTCUTS.actualSize, disabled: !hasDocument, onSelect: () => actions?.actualSize() },
        { label: '-' },
        { label: showRulers ? 'Hide Rulers' : 'Show Rulers', shortcut: 'Cmd+R', onSelect: toggleRulers },
        { label: showPanels ? 'Hide Panels' : 'Show Panels', onSelect: togglePanels },
      ],
    },
    {
      label: 'Window',
      items: [
        panelItem('layers'),
        panelItem('properties'),
        panelItem('history'),
        panelItem('color'),
      ],
    },
    {
      label: 'Help',
      items: [
        { label: 'Keyboard Shortcuts', onSelect: () => setShortcutsDialogOpen(true) },
        { label: 'About GIMPshop Web', onSelect: () => setAboutDialogOpen(true) },
      ],
    },
  ];

  const submitNewDocument = () => {
    void actions?.createNewDocument({ width: newWidth, height: newHeight, dpi: newDpi, fill });
    setNewDialogOpen(false);
  };

  const submitExport = () => {
    void actions?.exportComposite({ format: exportFormat, quality: exportQuality, scale: exportScale, background: exportBackground });
    setExportDialogOpen(false);
  };

  const submitCanvasSize = () => {
    actions?.resizeCanvas({ width: canvasWidth, height: canvasHeight });
    setCanvasDialogOpen(false);
  };

  const submitScaleImage = () => {
    actions?.scaleImage({ width: scaleWidth, height: scaleHeight });
    setScaleDialogOpen(false);
  };

  return (
    <>
      <header className="flex h-topbar items-center border-b border-strong bg-app">
        <div className="flex h-full w-[172px] items-center gap-2 border-r border-border px-3">
          <div className="grid h-6 w-6 place-items-center rounded border border-accent-muted bg-accent-muted text-accent-hover">
            <Box aria-hidden="true" className="h-4 w-4" />
          </div>
          <div className="min-w-0 leading-none">
            <div className="truncate text-[13px] font-semibold tracking-normal text-primary">GIMPshop Web</div>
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
          {document ? document.name + (dirty ? '*' : '') + ' @ ' + Math.round(viewport.zoom * 100).toString() + '%' : 'No document'}
        </div>
      </header>

      <DocumentSizeDialog
        actionLabel="Create"
        fill={fill}
        height={newHeight}
        includeDpi
        onFillChange={setFill}
        onHeightChange={setNewHeight}
        onOpenChange={setNewDialogOpen}
        onSubmit={submitNewDocument}
        onWidthChange={setNewWidth}
        open={newDialogOpen}
        setDpi={setNewDpi}
        title="New Document"
        width={newWidth}
        dpi={newDpi}
      />
      <SizeOnlyDialog
        actionLabel="Apply"
        height={canvasHeight}
        onHeightChange={setCanvasHeight}
        onOpenChange={setCanvasDialogOpen}
        onSubmit={submitCanvasSize}
        onWidthChange={setCanvasWidth}
        open={canvasDialogOpen}
        title="Canvas Size"
        width={canvasWidth}
      />
      <SizeOnlyDialog
        actionLabel="Scale"
        height={scaleHeight}
        onHeightChange={setScaleHeight}
        onOpenChange={setScaleDialogOpen}
        onSubmit={submitScaleImage}
        onWidthChange={setScaleWidth}
        open={scaleDialogOpen}
        title="Image Size"
        width={scaleWidth}
      />
      <ExportDialog
        documentName={document?.name ?? null}
        documentWidth={document?.width ?? null}
        documentHeight={document?.height ?? null}
        exportBackground={exportBackground}
        exportFormat={exportFormat}
        exportQuality={exportQuality}
        exportScale={exportScale}
        onBackgroundChange={setExportBackground}
        onFormatChange={setExportFormat}
        onOpenChange={setExportDialogOpen}
        onQualityChange={setExportQuality}
        onScaleChange={setExportScale}
        onSubmit={submitExport}
        open={exportDialogOpen}
      />
      <ShortcutsDialog open={shortcutsDialogOpen} onOpenChange={setShortcutsDialogOpen} />
      <AboutDialog open={aboutDialogOpen} onOpenChange={setAboutDialogOpen} />
    </>
  );
}

interface DocumentSizeDialogProps {
  actionLabel: string;
  fill: NewDocumentFill;
  height: number;
  includeDpi?: boolean;
  onFillChange: (fill: NewDocumentFill) => void;
  onHeightChange: (height: number) => void;
  onOpenChange: (open: boolean) => void;
  onSubmit: () => void;
  onWidthChange: (width: number) => void;
  open: boolean;
  setDpi: (dpi: number) => void;
  title: string;
  width: number;
  dpi: number;
}

function DocumentSizeDialog({
  actionLabel,
  dpi,
  fill,
  height,
  includeDpi = false,
  onFillChange,
  onHeightChange,
  onOpenChange,
  onSubmit,
  onWidthChange,
  open,
  setDpi,
  title,
  width,
}: DocumentSizeDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={title}>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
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
                onWidthChange(preset.width);
                onHeightChange(preset.height);
              }}
              type="button"
            >
              {preset.label}
            </button>
          ))}
        </div>
        <SizeFields height={height} onHeightChange={onHeightChange} onWidthChange={onWidthChange} width={width} />
        {includeDpi ? (
          <NumberInput
            label="DPI"
            min={1}
            max={1200}
            onChange={(event) => setDpi(Math.max(1, Number(event.currentTarget.value)))}
            value={dpi}
          />
        ) : null}
        <div className="grid grid-cols-[72px_1fr] items-center gap-2">
          <span className="text-[11px] text-muted">Fill</span>
          <Select
            label="Document fill"
            onChange={(value) => {
              if (value === 'white' || value === 'foreground' || value === 'background') {
                onFillChange(value);
              } else {
                onFillChange('transparent');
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
        <DialogButtons actionLabel={actionLabel} onCancel={() => onOpenChange(false)} />
      </form>
    </Dialog>
  );
}

interface SizeOnlyDialogProps {
  actionLabel: string;
  height: number;
  onHeightChange: (height: number) => void;
  onOpenChange: (open: boolean) => void;
  onSubmit: () => void;
  onWidthChange: (width: number) => void;
  open: boolean;
  title: string;
  width: number;
}

function SizeOnlyDialog({ actionLabel, height, onHeightChange, onOpenChange, onSubmit, onWidthChange, open, title, width }: SizeOnlyDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={title}>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <SizeFields height={height} onHeightChange={onHeightChange} onWidthChange={onWidthChange} width={width} />
        <DialogButtons actionLabel={actionLabel} onCancel={() => onOpenChange(false)} />
      </form>
    </Dialog>
  );
}

function SizeFields({
  height,
  onHeightChange,
  onWidthChange,
  width,
}: {
  height: number;
  onHeightChange: (height: number) => void;
  onWidthChange: (width: number) => void;
  width: number;
}) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <NumberInput label="W" min={1} max={16384} onChange={(event) => onWidthChange(Math.max(1, Number(event.currentTarget.value)))} value={width} />
      <NumberInput label="H" min={1} max={16384} onChange={(event) => onHeightChange(Math.max(1, Number(event.currentTarget.value)))} value={height} />
    </div>
  );
}

function DialogButtons({ actionLabel, onCancel }: { actionLabel: string; onCancel: () => void }) {
  return (
    <div className="flex justify-end gap-2 border-t border-border pt-3">
      <button
        className="focus-ring h-8 rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
        onClick={onCancel}
        type="button"
      >
        Cancel
      </button>
      <button
        className="focus-ring h-8 rounded border border-accent-muted bg-accent-muted px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-accent hover:text-white"
        type="submit"
      >
        {actionLabel}
      </button>
    </div>
  );
}

type ExportBackground = 'transparent' | 'white' | 'black';

interface ExportDialogProps {
  documentName: string | null;
  documentWidth: number | null;
  documentHeight: number | null;
  exportBackground: ExportBackground;
  exportFormat: ExportFormat;
  exportQuality: number;
  exportScale: number;
  onBackgroundChange: (background: ExportBackground) => void;
  onFormatChange: (format: ExportFormat) => void;
  onOpenChange: (open: boolean) => void;
  onQualityChange: (quality: number) => void;
  onScaleChange: (scale: number) => void;
  onSubmit: () => void;
  open: boolean;
}

const EXPORT_SCALE_OPTIONS = [
  { value: '0.25', label: '25%' },
  { value: '0.5', label: '50%' },
  { value: '1', label: '100%' },
  { value: '2', label: '200%' },
  { value: '3', label: '300%' },
];

function ExportDialog({
  documentName,
  documentWidth,
  documentHeight,
  exportBackground,
  exportFormat,
  exportQuality,
  exportScale,
  onBackgroundChange,
  onFormatChange,
  onOpenChange,
  onQualityChange,
  onScaleChange,
  onSubmit,
  open,
}: ExportDialogProps) {
  const targetWidth = documentWidth ? Math.max(1, Math.round(documentWidth * exportScale)) : null;
  const targetHeight = documentHeight ? Math.max(1, Math.round(documentHeight * exportScale)) : null;
  const targetSize = targetWidth && targetHeight ? `${targetWidth} x ${targetHeight} px` : '-';
  const backgroundForFormat: ExportBackground = exportFormat === 'jpeg' && exportBackground === 'transparent' ? 'white' : exportBackground;

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Export As">
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <div className="grid grid-cols-[88px_1fr] items-center gap-2">
          <span className="text-[11px] text-muted">Format</span>
          <Select
            label="Export format"
            onChange={(value) => {
              if (value === 'jpeg' || value === 'webp') {
                onFormatChange(value);
              } else {
                onFormatChange('png');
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
        <div className="grid grid-cols-[88px_1fr] items-center gap-2">
          <span className="text-[11px] text-muted">Scale</span>
          <Select
            label="Export scale"
            onChange={(value) => onScaleChange(Number(value) || 1)}
            options={EXPORT_SCALE_OPTIONS}
            value={String(exportScale)}
          />
        </div>
        <div className="grid grid-cols-[88px_1fr] items-center gap-2">
          <span className="text-[11px] text-muted">Background</span>
          <Select
            label="Export background"
            onChange={(value) => onBackgroundChange(value === 'white' || value === 'black' ? value : 'transparent')}
            options={
              exportFormat === 'jpeg'
                ? [
                    { value: 'white', label: 'White' },
                    { value: 'black', label: 'Black' },
                  ]
                : [
                    { value: 'transparent', label: 'Transparent' },
                    { value: 'white', label: 'White' },
                    { value: 'black', label: 'Black' },
                  ]
            }
            value={backgroundForFormat}
          />
        </div>
        {exportFormat !== 'png' ? (
          <div className="grid grid-cols-[88px_1fr_44px] items-center gap-2">
            <span className="text-[11px] text-muted">Quality</span>
            <Slider label="Export quality" min={1} max={100} onChange={(value) => onQualityChange(value / 100)} value={Math.round(exportQuality * 100)} />
            <span className="numeric text-right text-[11px] text-secondary">{Math.round(exportQuality * 100)}%</span>
          </div>
        ) : null}
        <div className="rounded border border-border bg-input px-3 py-2 text-[12px] text-secondary">
          <div className="flex items-center justify-between gap-3">
            <span className="truncate">{documentName ?? 'No document'}</span>
            <span className="numeric text-primary">{targetSize}</span>
          </div>
          {exportFormat === 'jpeg' ? (
            <div className="mt-2 border-t border-border pt-2 text-[11px] text-muted">
              JPEG has no alpha channel; transparent pixels flatten onto the chosen background.
            </div>
          ) : null}
        </div>
        <DialogButtons actionLabel="Export" onCancel={() => onOpenChange(false)} />
      </form>
    </Dialog>
  );
}

function ShortcutsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const rows = [
    ['Tools', 'V Move, M Marquee, L Lasso, W Wand, C Crop, B Brush, N Pencil, E Eraser, G Gradient, Shift+G Bucket, I Picker, Z Zoom, H Hand'],
    ['Edit', 'Cmd+Z undo, Shift+Cmd+Z redo, Ctrl+Y redo'],
    ['Select', 'Cmd+A all, Cmd+D none, Shift+Cmd+I invert'],
    ['Layer', 'Shift+Cmd+N new, Cmd+J duplicate, Cmd+G group, Cmd+E merge down'],
    ['View', 'Cmd+0 fit, Cmd+1 100%, Cmd++ / Cmd+- zoom'],
    ['Brush and Color', '[ / ] size, Shift+[ / Shift+] hardness, X swap colors, D default colors'],
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Keyboard Shortcuts">
      <div className="space-y-3">
        {rows.map(([title, detail]) => (
          <div className="rounded border border-border bg-input px-3 py-2" key={title}>
            <div className="text-[12px] font-medium text-primary">{title}</div>
            <div className="mt-1 text-[11px] leading-5 text-secondary">{detail}</div>
          </div>
        ))}
      </div>
    </Dialog>
  );
}

function AboutDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="About GIMPshop Web">
      <div className="space-y-3 text-[12px] leading-5 text-secondary">
        <div>
          <div className="text-[15px] font-semibold text-primary">GIMPshop Web</div>
          <div className="text-[11px] text-muted">Client-side, WebGL2 photo editor</div>
        </div>
        <p>
          Built with Vite, React 18, TypeScript, Zustand, Tailwind CSS, Radix UI, lucide-react, and a WebGL2 compositor.
        </p>
        <p>
          Blend modes, color operations, filters, selections, and the non-destructive pipeline are modeled after GIMP and GEGL algorithms.
        </p>
      </div>
    </Dialog>
  );
}
