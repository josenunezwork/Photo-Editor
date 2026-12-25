import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';

import { clsx } from 'clsx';
import { ChevronDown } from 'lucide-react';

import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { fullResolutionBlockReason } from '@/lib/image/fullResolution';
import { selectionBarActionLabel, selectionBarActionTooltip, selectionBarEmptySummary, selectionBarSummary } from '@/lib/selection/selectionBarCopy';
import { nextStepsStripItemMetas, runNextStepsStripSuggestion } from '@/lib/shell/nextStepsStrip';
import { selectedSubjectIsNewest, selectionCoversWholeCanvas, selectionSteps, type ContextualCommandSuggestion } from '@/lib/shell/contextualCommands';
import { SUBJECT_SELECTION_COPY } from '@/lib/selection/subjectSelectionCopy';
import { SHORTCUTS } from '@/lib/shell/keymap';
import { activeLayerOf } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { Copy } from '@/ui/icons/glyphs/file';
import { MendAdd } from '@/ui/icons/glyphs/mend';
import { FitView } from '@/ui/icons/glyphs/place';
import { Deselect, GrowSelection, InvertSelection } from '@/ui/icons/glyphs/selection';
import { Dropdown, type DropdownItem } from '@/ui/primitives/Dropdown';
import { Tooltip } from '@/ui/primitives/Tooltip';

import { useCanvasActions } from './CanvasActionsContext';
import { GLYPH_STEP_CLASS, STEP_GLYPH_SIZE, StepButton, StepDivider, WORDED_STEP_CLASS } from './overlay/StepButton';
import { maskStepOnPhoto } from './overlay/maskStepOnPhoto';
import { stepGlyph } from './overlay/stepGlyphs';
import { auditionPlace, useStepPreview } from './overlay/useStepPreview';

const FILL = 'editor.edit.content-aware-fill';
const AREA_STEPS = ['editor.layer.add-mask-from-selection', 'editor.layer.layer-via-copy', 'editor.image.crop-to-selection'];
const FEATHER = 'editor.select.feather';
const MODIFY_STEPS = ['editor.select.grow', 'editor.select.shrink', 'editor.select.smooth', 'editor.select.border'];
const OUTLINE_STEPS = ['editor.select.refine-edge', 'editor.select.transform-selection'];

export interface SelectionBarProps {
  readonly className: string;
  readonly onCopy: () => void;
  readonly onDeselect: () => void;
  readonly onFit: () => void;
  readonly onInvert: () => void;
  readonly outlineShown: boolean;
  /** The commands the menu bar has registered, and word of a new registration. */
  readonly registry: {
    readonly getCommands: () => readonly PaletteCommand[];
    readonly subscribe: (listener: () => void) => () => void;
  };
  readonly selection: Selection;
}

/** The selection's own bar, for where the next-steps strip is absent: Pro, Ask open, or a selection with nothing in it. */
export function SelectionBar({ className, onCopy, onDeselect, onFit, onInvert, outlineShown, registry, selection }: SelectionBarProps) {
  const { bounds } = selection;
  const commands = useSyncExternalStore(registry.subscribe, registry.getCommands);
  const actions = useCanvasActions();
  const layer = useEditorStore((state) => (state.document ? activeLayerOf(state.document) : null));
  const newestChangeLabel = useEditorStore((state) => state.history.undoStack.at(-1)?.label ?? null);
  const subject = selectedSubjectIsNewest({ newestChangeLabel });
  const locked = layer?.locked ?? false;
  const layerType = layer?.text ? 'text' : layer?.vector ? 'vector' : (layer?.type ?? null);
  const steps = useMemo(() => (selection.bounds ? selectionSteps({
    activeLayerLocked: locked,
    activeLayerType: layerType,
    dirty: false,
    hasDocument: true,
    hasSelection: true,
    isFreshBlankCanvas: false,
    newestChangeLabel,
    selectionCoversCanvas: selectionCoversWholeCanvas(selection),
  }, commands) : new Map<string, ContextualCommandSuggestion>()), [commands, layerType, locked, newestChangeLabel, selection]);

  const placeRef = useRef<{ hide: () => void } | null>(null);
  const { endPreview, schedulePreview } = useStepPreview((suggestion) => {
    placeRef.current?.hide();
    placeRef.current = suggestion?.preview?.kind === 'place' ? auditionPlace(suggestion.preview.place) : null;
  });
  // The marks show one selection; a changed one is a different promise.
  useEffect(() => endPreview, [endPreview, selection]);

  const run = (suggestion: ContextualCommandSuggestion) => {
    // The strip's own admission: a quick preview of a large photo is never edited in the original's place.
    const blocked = fullResolutionBlockReason(useEditorStore.getState().document?.id);
    if (blocked) actions?.showToast(blocked, 'info');
    else runNextStepsStripSuggestion(maskStepOnPhoto(suggestion, () => actions));
  };
  const present = (ids: readonly string[]) => ids.flatMap((id) => steps.get(id) ?? []);
  const button = (id: string, worded = false) => nextStepsStripItemMetas(present([id])).map((meta) => (
    <StepButton endPreview={endPreview} key={id} meta={meta} onRun={run} schedulePreview={schedulePreview} worded={worded} />
  ));
  const row = (suggestion: ContextualCommandSuggestion): DropdownItem => {
    const Glyph = stepGlyph(suggestion);
    const { command, label } = suggestion;
    return {
      icon: Glyph ? <Glyph size={STEP_GLYPH_SIZE} /> : <span />,
      label: label ?? command.title,
      // Its panel or dialog takes the focus; handing it back here would close or strand it.
      managesFocusOnClose: true,
      onSelect: () => run(suggestion),
      ...(command.shortcut ? { shortcut: command.shortcut } : {}),
    };
  };
  const modify = present(MODIFY_STEPS).map(row);
  const outline = present(OUTLINE_STEPS).map(row);
  const modifyRows = [...modify, ...(modify.length && outline.length ? [{ label: '-' }] : []), ...outline];

  return (
    <div
      className={className}
      data-selection-hud={!bounds ? 'empty' : 'active'}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <span
        className={clsx('numeric min-w-0 break-words pl-2 pr-1 text-[12px] text-secondary', !bounds && 'min-w-[min(12rem,100%)] flex-1')}
        role={!bounds ? 'status' : undefined}
      >
        {bounds ? selectionBarSummary(bounds, selection.feather ?? 0, outlineShown) : selectionBarEmptySummary()}
      </span>
      <div className="flex max-w-full shrink-0 flex-wrap items-center gap-0.5">
        {bounds ? (
          <>
            <Tooltip content={selectionBarActionTooltip('fit')} side="top">
              <button aria-label={selectionBarActionLabel('fit')} className={GLYPH_STEP_CLASS} onClick={onFit} type="button"><FitView size={STEP_GLYPH_SIZE} /></button>
            </Tooltip>
            <StepDivider />
            {subject ? null : button(FILL, true)}
            {button(AREA_STEPS[0]!, subject)}
            <Tooltip content={SUBJECT_SELECTION_COPY.mend} detail={SUBJECT_SELECTION_COPY.mendHint} side="top">
              <button aria-label={SUBJECT_SELECTION_COPY.mend} className={GLYPH_STEP_CLASS} onClick={() => actions?.mendSelection()} type="button"><MendAdd size={STEP_GLYPH_SIZE} /></button>
            </Tooltip>
            <Tooltip content={selectionBarActionTooltip('copy')} detail="What the photo shows inside the selection" side="top">
              <button aria-label={selectionBarActionLabel('copy')} className={GLYPH_STEP_CLASS} onClick={onCopy} type="button"><Copy size={STEP_GLYPH_SIZE} /></button>
            </Tooltip>
            {AREA_STEPS.slice(1).flatMap((id) => button(id))}
            {subject ? button(FILL) : null}
            <StepDivider />
            {button(FEATHER)}
          </>
        ) : null}
        {bounds && modifyRows.length ? (
          <Dropdown
            align="end" items={modifyRows} side="top" triggerTooltip="Modify Selection" triggerTooltipSide="top"
            trigger={(
              <button aria-label="Modify Selection" className={clsx(GLYPH_STEP_CLASS, '!w-9 !grid-flow-col !gap-0.5 data-[state=open]:bg-button-fill data-[state=open]:text-primary')} type="button">
                <GrowSelection size={STEP_GLYPH_SIZE} /><ChevronDown aria-hidden="true" className="h-3 w-3" />
              </button>
            )}
          />
        ) : null}
        <Tooltip content={selectionBarActionTooltip('invert', SHORTCUTS.selectInvert)} side="top">
          <button aria-label={selectionBarActionLabel('invert')} className={GLYPH_STEP_CLASS} onClick={onInvert} type="button"><InvertSelection size={STEP_GLYPH_SIZE} /></button>
        </Tooltip>
        <Tooltip content={selectionBarActionTooltip('deselect', SHORTCUTS.selectNone)} side="top">
          {/* With nothing selected, leaving is the one thing to do here, so it says so. */}
          <button aria-label={selectionBarActionLabel('deselect')} className={bounds ? GLYPH_STEP_CLASS : WORDED_STEP_CLASS} onClick={onDeselect} type="button">
            <Deselect size={STEP_GLYPH_SIZE} />
            {bounds ? null : selectionBarActionLabel('deselect')}
          </button>
        </Tooltip>
      </div>
    </div>
  );
}
