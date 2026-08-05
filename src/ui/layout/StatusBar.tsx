import {
  useEditorStore,
} from '@/state/editorStore';
import { documentMemoryStatusMeta, documentSaveStatusMeta, documentStructureStatusMeta } from '@/lib/documentStats';
import { getLayerChildren } from '@/model/Document';
import { navigatorViewSummary } from '@/lib/navigator';
import {
  statusBarColorPipelineMeta,
  statusBarEffectComparisonMeta,
  statusBarGeometryMeta,
  statusBarLayerMeta,
  statusBarPickerMeta,
  statusBarSelectionMeta,
  statusBarTargetMeta,
  statusBarToolMeta,
  statusBarZoomMeta,
  type PickerStatusBarMeta,
  type StatusBarMeta,
} from '@/lib/statusBar';
import { toolHintStatusMeta } from '@/lib/toolHints';
import { paintToolStatusLabel, paintToolStatusText } from '@/lib/toolStatus';
import { Tooltip } from '@/ui/primitives';
import { AutosaveProtectionIndicator } from '@/ui/layout/AutosaveProtectionIndicator';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';

function StatusValue({ className, meta }: { className?: string; meta: StatusBarMeta }) {
  return (
    <Tooltip content={meta.tooltip} side="top">
      <span aria-label={meta.ariaLabel} className={className ?? 'truncate text-secondary'}>
        {meta.label}
      </span>
    </Tooltip>
  );
}

function PickerStatusValue({ meta }: { meta: PickerStatusBarMeta }) {
  return (
    <Tooltip content={meta.tooltip} side="top">
      <span aria-label={meta.ariaLabel} className="flex min-w-0 items-center gap-1">
        {meta.swatchHex ? (
          <span
            aria-hidden="true"
            className="h-3 w-3 shrink-0 rounded-sm border border-border"
            style={{ backgroundColor: meta.swatchHex }}
          />
        ) : null}
        <span className="truncate text-secondary">{meta.label}</span>
      </span>
    </Tooltip>
  );
}

export function StatusBar() {
  const canvasActions = useCanvasActions();
  const experienceMode = useEditorStore((state) => state.experienceMode);
  const document = useEditorStore((state) => state.document);
  const dirty = useEditorStore((state) => state.dirty);
  const savedProjectName = useEditorStore((state) => state.savedProjectName);
  const history = useEditorStore((state) => state.history);
  const viewport = useEditorStore((state) => state.viewport);
  const canvasSize = useEditorStore((state) => state.canvasSize);
  const cursor = useEditorStore((state) => state.cursor);
  const activeTool = useEditorStore((state) => state.activeTool);
  const activeEditTarget = useEditorStore((state) => state.activeEditTarget);
  const toolOptions = useEditorStore((state) => state.toolOptions);
  const lastPickedColor = useEditorStore((state) => state.lastPickedColor);
  const foregroundColor = useEditorStore((state) => state.foregroundColor);
  const backgroundColor = useEditorStore((state) => state.backgroundColor);
  const compareEffectsEnabled = useEditorStore((state) => state.compareEffectsEnabled);
  const compareEffectsSplit = useEditorStore((state) => state.compareEffectsSplit);
  const compareEffectsPeek = useEditorStore((state) => state.compareEffectsPeek);
  const activeLayer = document?.layers.find((layer) => layer.id === document.activeLayerId) ?? null;
  const activeGroupChildCount = document && activeLayer?.type === 'group'
    ? getLayerChildren(document, activeLayer.id).length
    : undefined;
  const selection = document?.selection;
  const editingMask = Boolean(activeLayer && activeEditTarget?.layerId === activeLayer.id && activeEditTarget.kind === 'mask' && activeLayer.hasMask);
  const hasSelection = Boolean(selection?.bounds);
  const toolMeta = statusBarToolMeta(activeTool);
  const layerMeta = statusBarLayerMeta(activeLayer, activeGroupChildCount);
  const targetMeta = statusBarTargetMeta(activeLayer, editingMask);
  const layerGeometryMeta = statusBarGeometryMeta(activeLayer);
  const selectionMeta = statusBarSelectionMeta(selection);
  const pickerMeta = statusBarPickerMeta(lastPickedColor, toolOptions, { backgroundColor, foregroundColor });
  const paintStatusText = paintToolStatusText(activeTool, toolOptions);
  const paintStatusLabel = paintToolStatusLabel(activeTool);
  const viewSummary = document
    ? navigatorViewSummary(document.width, document.height, canvasSize.width, canvasSize.height, viewport)
    : null;
  const zoomMeta = statusBarZoomMeta(viewport.zoom, viewSummary?.coverageLabel);
  const colorPipelineMeta = statusBarColorPipelineMeta(document?.colorSettings, canvasActions?.renderPrecision ?? null);
  const effectComparisonMeta = statusBarEffectComparisonMeta(
    compareEffectsEnabled,
    compareEffectsSplit,
    compareEffectsPeek,
  );
  const documentStructureMeta = documentStructureStatusMeta(document);
  const saveStatusMeta = documentSaveStatusMeta(document, dirty, savedProjectName);
  const memoryMeta = documentMemoryStatusMeta(document, history);
  const hintMeta = toolHintStatusMeta(activeTool, {
    activeLayer: activeLayer ? { locked: activeLayer.locked, type: activeLayer.type } : null,
    editingMask,
    hasDocument: document !== null,
    hasSelection,
  });

  if (!document) {
    return (
      <footer
        aria-label="Editor status"
        className="numeric flex h-statusbar min-w-0 items-center gap-2 overflow-hidden border-t border-strong bg-app px-3 text-[11px] text-muted"
        data-document-state="empty"
        data-experience-mode={experienceMode}
      >
        <span className="shrink-0 font-medium text-secondary">No document</span>
        <span aria-hidden="true" className="h-3 w-px shrink-0 bg-border" />
        <span className="min-w-0 flex-1 truncate text-muted">
          Open, paste, or create a document to start editing.
        </span>
        <span className="hidden shrink-0 items-center gap-1 min-[560px]:flex">
          Tool: <StatusValue className="text-secondary" meta={toolMeta} />
        </span>
      </footer>
    );
  }

  if (experienceMode === 'essentials') {
    return (
      <footer
        aria-label="Editor status"
        className="numeric flex h-statusbar min-w-0 items-center gap-2 overflow-hidden border-t border-strong bg-app px-3 text-[11px] text-muted"
        data-document-state="ready"
        data-experience-mode="essentials"
      >
        <div className="flex shrink-0 items-center gap-2 border-r border-border pr-2">
          <StatusValue className="text-secondary" meta={zoomMeta} />
          {effectComparisonMeta ? (
            <StatusValue className="hidden shrink-0 text-accent-hover min-[820px]:inline" meta={effectComparisonMeta} />
          ) : null}
        </div>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-secondary">
            {document.name + (dirty ? '*' : '')}
          </span>
          <span className="shrink-0">
            <StatusValue className="text-muted" meta={saveStatusMeta} />
          </span>
          <AutosaveProtectionIndicator />
        </div>
        <span className="hidden shrink-0 min-[540px]:inline">
          Tool: <StatusValue className="text-secondary" meta={toolMeta} />
        </span>
        <div className="hidden min-w-0 max-w-[360px] flex-1 items-center gap-2 border-l border-border pl-2 min-[760px]:flex">
          <span className="shrink-0 text-[10px] font-medium uppercase tracking-normal text-accent-hover">Hint</span>
          <StatusValue className="truncate text-secondary" meta={hintMeta} />
        </div>
        {hasSelection ? (
          <span className="hidden max-w-[180px] min-w-0 items-center gap-1 min-[1120px]:flex">
            <span>Selection:</span>
            <StatusValue meta={selectionMeta} />
          </span>
        ) : null}
      </footer>
    );
  }

  return (
    <footer
      aria-label="Editor status"
      className="numeric flex h-statusbar min-w-0 items-center gap-2 overflow-hidden border-t border-strong bg-app px-3 text-[11px] text-muted"
      data-document-state="ready"
      data-experience-mode="pro"
    >
      <div className="flex shrink-0 items-center gap-2 border-r border-border pr-2">
        <StatusValue className="text-secondary" meta={zoomMeta} />
        <span className="hidden lg:inline"><StatusValue className="text-muted" meta={colorPipelineMeta} /></span>
        {effectComparisonMeta ? (
          <StatusValue className="hidden shrink-0 text-accent-hover min-[700px]:inline" meta={effectComparisonMeta} />
        ) : null}
      </div>
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-secondary">{document.name + (dirty ? '*' : '')}</span>
        <span className="shrink-0">State: <StatusValue className="text-secondary" meta={saveStatusMeta} /></span>
        <AutosaveProtectionIndicator />
        <span className="hidden shrink-0 xl:inline">{document.width.toString() + ' x ' + document.height.toString() + ' px'}</span>
        <span className="hidden shrink-0 xl:inline">{document.dpi.toString() + ' dpi'}</span>
        <span className="hidden max-w-[280px] shrink truncate 2xl:inline"><StatusValue meta={documentStructureMeta} /></span>
        <span className="hidden shrink-0 2xl:inline">Mem <StatusValue className="text-secondary" meta={memoryMeta} /></span>
      </div>
      <div className="hidden min-w-0 max-w-[220px] shrink items-center gap-1 md:flex">
        <span>Layer:</span>
        <StatusValue meta={layerMeta} />
      </div>
      {activeLayer ? (
        <span className="hidden shrink-0 xl:inline">Target: <StatusValue className="text-secondary" meta={targetMeta} /></span>
      ) : null}
      {layerGeometryMeta ? (
        <span className="hidden max-w-[250px] min-w-0 shrink items-center gap-1 2xl:flex">
          <span>Geom:</span>
          <StatusValue meta={layerGeometryMeta} />
        </span>
      ) : null}
      {activeTool === 'picker' ? (
        <span className="hidden max-w-[320px] min-w-0 shrink items-center gap-1 2xl:flex">
          <span>{lastPickedColor ? 'Last pick:' : 'Pick:'}</span>
          <PickerStatusValue meta={pickerMeta} />
        </span>
      ) : null}
      {paintStatusText ? (
        <span className="hidden max-w-[360px] min-w-0 shrink items-center gap-1 2xl:flex">
          <span>{paintStatusLabel ?? 'Brush'}:</span>
          <span className="truncate text-secondary">{paintStatusText}</span>
        </span>
      ) : null}
      <span className="hidden shrink-0 min-[540px]:inline">Tool: <StatusValue className="text-secondary" meta={toolMeta} /></span>
      <span className="hidden max-w-[360px] min-w-[140px] flex-1 items-center gap-1 lg:flex">
        <span>Hint:</span>
        <StatusValue meta={hintMeta} />
      </span>
      <span className="hidden shrink-0 2xl:inline">{cursor ? 'x ' + cursor.x.toString() + ', y ' + cursor.y.toString() : 'x -, y -'}</span>
      <span className="hidden max-w-[220px] min-w-0 shrink items-center gap-1 xl:flex">
        <span>Selection:</span>
        <StatusValue meta={selectionMeta} />
      </span>
    </footer>
  );
}
