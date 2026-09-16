import {
  useEditorStore,
} from '@/state/editorStore';
import { documentMemoryStatusMeta, documentSaveStatusMeta, documentStructureStatusMeta } from '@/lib/document/documentStats';
import { getLayerChildren } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import { navigatorViewSummary } from '@/lib/shell/navigator';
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
} from '@/lib/shell/statusBar';
import { toolHintStatusMeta } from '@/lib/shell/toolHints';
import { paintToolStatusLabel, paintToolStatusText, statusBarFieldClass } from '@/lib/shell/toolStatus';
import { Tooltip } from '@/ui/primitives';
import { AutosaveProtectionIndicator } from '@/ui/layout/AutosaveProtectionIndicator';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { dimensionText } from '@/lib/shell/copyFormat';

/**
 * The row has two kinds of label. Seven key/value readouts spell their key as
 * `State:`, `Layer:`, `Mem:`, `Target:`, `Geom:`, `Tool:` and `Selection:`. The
 * Hint is the one field that is a sentence rather than a value, so it takes a
 * micro-label instead of a key -- the same one in Essentials and in Pro. It is
 * `text-muted` in both: the accent it used to wear in Essentials put a state
 * hue on label text, which AGENTS.md reserves for a border, an icon or a fill.
 */
const STATUS_BAR_HINT_KEY_CLASS = 'shrink-0 text-[10px] font-medium uppercase tracking-normal text-muted';

/**
 * Every Pro and Essentials status field renders through here, and every one of
 * them states a full sentence — 'Active tool: Brush, shortcut B', 'Selection
 * bounds: 10 x 5 px, footprint 25% of canvas at x 2, y 1' — beside an
 * abbreviated readout.
 *
 * That sentence used to be an `aria-label` on a bare `<span>`. A span with no
 * role maps to `role=generic`, where ARIA 1.2 PROHIBITS naming: the browser
 * discards the label and exposes the element unnamed, so the app's densest
 * readout surface said nothing at all. jsdom does not implement the
 * prohibition, which is why the old assertions passed while the browser
 * dropped the name.
 *
 * The repo's shipped answer (MenuBar's document chip) is the pattern used
 * here: hide the abbreviation from assistive technology and put the sentence
 * beside it as content, which no role prohibits. The visible text is unchanged.
 *
 * `relative` on the host is load-bearing, not decoration. `sr-only` is
 * `position: absolute`, and a static ancestor is not a containing block — so
 * the full sentence was laid out at its static position, escaped the
 * `truncate` ancestor's `overflow: hidden` entirely, and pushed the DOCUMENT's
 * scroll width past the viewport: 1135 px against 1024 px with the transform
 * tool's hint active (measured 2026-09-16), which is the `hOverflow` the
 * census counted on both Ask surfaces at `tablet1024touch`. Positioning the
 * host makes it the containing block, so its own clipping applies and the
 * invisible sentence stops widening the page.
 */
function StatusValue({ className, meta }: { className?: string; meta: StatusBarMeta }) {
  return (
    <Tooltip content={meta.tooltip} side="top">
      <span className={'relative ' + (className ?? 'truncate text-secondary')}>
        <span aria-hidden="true">{meta.label}</span>
        <span className="sr-only">{meta.ariaLabel}</span>
      </span>
    </Tooltip>
  );
}

function PickerStatusValue({ meta }: { meta: PickerStatusBarMeta }) {
  return (
    <Tooltip content={meta.tooltip} side="top">
      <span className="relative flex min-w-0 items-center gap-1">
        {meta.swatchHex ? (
          <span
            aria-hidden="true"
            className="h-3 w-3 shrink-0 rounded-sm border border-border"
            style={{ backgroundColor: meta.swatchHex }}
          />
        ) : null}
        <span aria-hidden="true" className="truncate text-secondary">{meta.label}</span>
        <span className="sr-only">{meta.ariaLabel}</span>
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
  const savedProjectDestination = useEditorStore((state) => state.savedProjectDestination);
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
  const quickMaskActive = useEditorStore((state) => state.quickMaskActive);
  const compareEffectsEnabled = useEditorStore((state) => state.compareEffectsEnabled);
  const compareEffectsSplit = useEditorStore((state) => state.compareEffectsSplit);
  const compareEffectsPeek = useEditorStore((state) => state.compareEffectsPeek);
  const activeLayer = activeLayerOf(document);
  const activeGroupChildCount = document && activeLayer?.type === 'group'
    ? getLayerChildren(document, activeLayer.id).length
    : undefined;
  const selection = document?.selection;
  const editingMask = Boolean(activeLayer && activeEditTarget?.layerId === activeLayer.id && activeEditTarget.kind === 'mask' && activeLayer.hasMask);
  const hasSelection = Boolean(selection?.bounds);
  const toolMeta = statusBarToolMeta(activeTool);
  const layerMeta = statusBarLayerMeta(activeLayer, activeGroupChildCount);
  const targetMeta = statusBarTargetMeta(activeLayer, editingMask, quickMaskActive);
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
  const saveStatusMeta = documentSaveStatusMeta(document, dirty, savedProjectName, savedProjectDestination);
  const memoryMeta = documentMemoryStatusMeta(document, history);
  const hintMeta = toolHintStatusMeta(activeTool, {
    activeLayer: activeLayer ? { locked: activeLayer.locked, type: activeLayer.type, vector: Boolean(activeLayer.vector) } : null,
    editingMask,
    hasDocument: document !== null,
    hasSelection,
    quickMaskActive,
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
        {/* Flat row, not a nested flex-1 box: a nested box with shrink-0 children
            overflows its own width and paints over the field beside it. */}
        <span className="min-w-0 min-[540px]:min-w-[120px] flex-1 truncate text-secondary">
          {document.name + (dirty ? '*' : '')}
        </span>
        <span className="shrink-0">
          <StatusValue className="text-muted" meta={saveStatusMeta} />
        </span>
        <AutosaveProtectionIndicator />
        <span className="hidden shrink-0 min-[540px]:inline">
          Tool: <StatusValue className="text-secondary" meta={toolMeta} />
        </span>
        <div className="hidden min-w-0 max-w-[640px] flex-[3_1_0%] items-center gap-2 border-l border-border pl-2 min-[760px]:flex">
          <span className={STATUS_BAR_HINT_KEY_CLASS}>Hint</span>
          <StatusValue className="truncate text-secondary" meta={hintMeta} />
        </div>
        {hasSelection ? (
          <span className="hidden max-w-[180px] min-w-0 shrink items-center gap-1 min-[1120px]:flex">
            <span className="shrink-0">Selection:</span>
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
        <span className={statusBarFieldClass('color-pipeline')}><StatusValue className="text-muted" meta={colorPipelineMeta} /></span>
        {effectComparisonMeta ? (
          <span className={statusBarFieldClass('effect-comparison')}>
            <StatusValue className="text-accent-hover" meta={effectComparisonMeta} />
          </span>
        ) : null}
      </div>
      {/* Every readout below is a direct child of the bar. The document group
          used to be a nested `flex-1` box holding shrink-0 children: once their
          widths passed its share the box overflowed and painted over the field
          after it, which is how the shipped bar rendered `Mem 52 MBayer:`. A flat
          row cannot do that — the bar's own `overflow-hidden` is the only clip,
          and the fields that can truncate are the ones that give way. */}
      <span className="min-w-0 flex-1 truncate text-secondary min-[768px]:min-w-[120px]">{document.name + (dirty ? '*' : '')}</span>
      <span className="shrink-0">State: <StatusValue className="text-secondary" meta={saveStatusMeta} /></span>
      <AutosaveProtectionIndicator />
      <span className={statusBarFieldClass('document-size')}>{dimensionText(document.width, document.height)}</span>
      <span className={statusBarFieldClass('document-dpi')}>{document.dpi.toString() + ' dpi'}</span>
      <span className={statusBarFieldClass('structure') + ' min-w-0 max-w-[280px] shrink items-center'}><StatusValue meta={documentStructureMeta} /></span>
      <span className={statusBarFieldClass('memory')}>Mem: <StatusValue className="text-secondary" meta={memoryMeta} /></span>
      <span className={statusBarFieldClass('layer') + ' min-w-0 max-w-[220px] shrink items-center gap-1'}>
        <span className="shrink-0">Layer:</span>
        <StatusValue meta={layerMeta} />
      </span>
      {activeLayer || quickMaskActive ? (
        <span className={statusBarFieldClass('target')}>Target: <StatusValue className="text-secondary" meta={targetMeta} /></span>
      ) : null}
      {layerGeometryMeta ? (
        <span className={statusBarFieldClass('geometry') + ' min-w-0 max-w-[250px] shrink items-center gap-1'}>
          <span className="shrink-0">Geom:</span>
          <StatusValue meta={layerGeometryMeta} />
        </span>
      ) : null}
      {activeTool === 'picker' ? (
        <span className={statusBarFieldClass('picker') + ' min-w-0 max-w-[320px] shrink items-center gap-1'}>
          <span className="shrink-0">{lastPickedColor ? 'Last pick:' : 'Pick:'}</span>
          <PickerStatusValue meta={pickerMeta} />
        </span>
      ) : null}
      {paintStatusText ? (
        <span className={statusBarFieldClass('paint') + ' min-w-0 max-w-[360px] shrink items-center gap-1'}>
          <span className="shrink-0">{paintStatusLabel ?? 'Brush'}:</span>
          <span className="truncate text-secondary">{paintStatusText}</span>
        </span>
      ) : null}
      <span className={statusBarFieldClass('tool')}>Tool: <StatusValue className="text-secondary" meta={toolMeta} /></span>
      {/* The Hint is the one field that is a sentence rather than a key/value
          pair, so it is the one field with a floor instead of a ceiling: three
          shares of the free space and a 380 px minimum — enough for a typical
          tool hint whole — that the truncatable key/value fields yield to. Its
          breakpoint (1024 px) arrives before every field that used to crowd
          it; the 640 px cap hands the surplus back once the sentence fits.

          The floor is itself gated at 1280 px, because a floor a row cannot
          honour is not a floor but an overflow: at 1024 px with the transform
          tool's hint active the row's min-content came to 1041 px and the
          DOCUMENT scrolled 17 px sideways (measured 2026-09-16; the census
          counted it as `hOverflow` on both Ask surfaces at `tablet1024touch`).
          Between 1024 and 1279 the sentence therefore truncates like every
          other field — it is still the widest of them, since it keeps the
          three grow shares — and from 1280 up, where the whole row fits with
          room to spare, the 380 px floor returns unchanged. */}
      <span className={statusBarFieldClass('hint') + ' min-w-0 min-[1280px]:min-w-[380px] max-w-[640px] flex-[3_1_0%] items-center gap-1'}>
        <span className={STATUS_BAR_HINT_KEY_CLASS}>Hint</span>
        <StatusValue meta={hintMeta} />
      </span>
      <span className={statusBarFieldClass('cursor')}>{cursor ? 'x ' + cursor.x.toString() + ', y ' + cursor.y.toString() : 'x -, y -'}</span>
      <span className={statusBarFieldClass('selection') + ' min-w-0 max-w-[220px] shrink items-center gap-1'}>
        <span className="shrink-0">Selection:</span>
        <StatusValue meta={selectionMeta} />
      </span>
    </footer>
  );
}
