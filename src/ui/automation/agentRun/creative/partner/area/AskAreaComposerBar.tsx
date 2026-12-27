import { Suspense, useSyncExternalStore } from 'react';
import { useCanvasDraftPresent } from '@/lib/shell/canvasDraftPresence';
import { useDocumentExceptEffectPreview } from '@/state/effectPreviewDocument';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { BrushGlyph, PointGlyph } from '@/ui/primitives/askAreaGlyphs';
import { AskStatusGlyph } from '@/ui/primitives/askStatusGlyphs';
import { SkeletonSheen } from '@/ui/primitives/SkeletonSheen';
import { ASK_AREA_COPY } from './askAreaCopy';
import { ASK_TOOL_ON_CLASS } from '@/ui/automation/agentRun/creative/partner/askConversationStyle';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { setAskAreaLinked, useAskAreaLinked } from './askAreaLink';
import { AskAreaChip } from './AskAreaChip';
import { MODEL_START_COPY } from '@/lib/segmentation/modelStartCopy';
import {
  cancelAskAreaPendingRequest,
  askAreaClearedBySize,
  clearAskMarkedArea,
  toggleAskAreaToolMode,
  useActiveAskArea,
  useAskAreaSurfaceFocused,
} from './askAreaState';
import { useAskAreaFinderQuestion, useAskAreaFinderSendHeld } from './askAreaFinderQuestion';
import { readAskCutoutFinderDownloading, readAskCutoutFinderPrompt, subscribeAskCutoutFinderPrompt } from '@/ui/automation/agentRun/creative/partner/askCutoutFinderQuestion';
import { useAskAreaSelectorDownload } from './askAreaSelectorDownload';
import { askKeyTitle } from '@/lib/shell/askKeys';
import { ASK_AREA_TOOL_CHORDS } from '@/lib/shell/askShortcutHints';
import { shortcutGlyphLabel } from '@/lib/shell/keymap';
import { OBJECT_FINDER_STARTS } from '@/lib/shell/statusHintText';
import { askAreaMarkCoversMostOfPhoto } from './askAreaClickedPart';
import { askAreaPickWarningFor, askAreaWarningMark, getAskAreaPickWarning, prepareAskAreaQuickPick, subscribeAskAreaPickWarning } from './askAreaSegmentation';

// The mark's own menu on the photo (Remove object · Recolor · More) draws once something is marked; it loads as
// agent-ask-surfaces, fetched when this bar first mounts, so it is there before the first click on the photo.
const AskAreaPhotoTag = retryableSurface(async () => ({ default: (await import('./AskAreaPhotoTag')).AskAreaPhotoTag }), 'Mark menu', 'inline');
// The photo's things to tap come a moment after the photo, when the finder on this device has looked.
const AskAreaThingsRow = retryableSurface(async () => ({ default: (await import('./AskAreaThingsRow')).AskAreaThingsRow }), 'Things in this photo', 'inline');
// The download question is met once per device, so the line and the project screens' button styles load with it.
const AskAreaFinderAsk = retryableSurface(async () => ({ default: (await import('./AskAreaFinderAsk')).AskAreaFinderAsk }), 'Object finder', 'inline');
const AskCutoutFinderAsk = retryableSurface(async () => ({ default: (await import('@/ui/automation/agentRun/creative/partner/AskCutoutFinderAsk')).AskCutoutFinderAsk }), 'Cut-out finder', 'inline');
/** Fetches the mark menu ahead of the first mark; Ask's box calls it as it mounts. */
export function preloadAskMarkMenu(): Promise<void> { return AskAreaPhotoTag.preload(); }

/**
 * Hovering or focusing Brush starts the photo's quick-pick matte so a stroke finds it warm;
 * the object finder's download starts only after the person presses Download (AskAreaFinderAsk.tsx).
 */
const warmQuickPick = () => { prepareAskAreaQuickPick(); };

export interface AskAreaComposerBarProps {
  readonly disabled?: boolean;
  readonly includeTools?: boolean;
  /** Opens the card for one picture from the waiting words, instead of the click they wait for. */
  readonly onPictureInstead?: (() => void) | null;
}

/**
 * Ghost tools inside the composer surface; the one that is on takes the Ask tint (`ASK_TOOL_ON_CLASS`), the hue of the
 * composer's own ring round it, so the control never carries two accents.
 */
function toggleButtonClass(active: boolean): string {
  return `btn focus-ring ask-focus-ring mo-press inline-flex h-7 items-center gap-1 rounded border border-transparent px-2 text-[12px] font-medium leading-4 transition-colors duration-150 ease-pro [@media(pointer:coarse)]:h-11 group-has-[[data-ask-send-face=engine]]/tools:w-7 group-has-[[data-ask-send-face=engine]]/tools:justify-center group-has-[[data-ask-send-face=engine]]/tools:gap-0 group-has-[[data-ask-send-face=engine]]/tools:px-0 group-has-[[data-ask-composer-count]]/tools:w-7 group-has-[[data-ask-composer-count]]/tools:justify-center group-has-[[data-ask-composer-count]]/tools:gap-0 group-has-[[data-ask-composer-count]]/tools:px-0 [@media(pointer:coarse)]:group-has-[[data-ask-send-face=engine]]/tools:w-11 ${
    active
      ? ASK_TOOL_ON_CLASS
      : 'btn-ghost text-secondary hover:bg-button-fill hover:text-primary'
  }`;
}

/**
 * Inline `Brush Area` button mounted inside AskComposer's surface tools row; clicking the photo
 * directly on Move marks objects in live mode, so Point is no longer a mode button to arm.
 */
export function AskAreaComposerTools({ disabled = false }: { readonly disabled?: boolean }) {
  const openDocument = useDocumentExceptEffectPreview();
  const area = useActiveAskArea(openDocument);
  // A click waiting on the download question holds nothing back: brushing by hand is one way past it.
  const asking = useAskAreaFinderQuestion() === 'ask';
  if (!openDocument) return null;
  const unavailableReason = area.finding && !asking ? ASK_AREA_COPY.toolsWaitForFinder : disabled ? ASK_AREA_COPY.toolsWaitForTyping : null;

  return (
    <div
      role="group"
      aria-label={ASK_AREA_COPY.areaControlsGroup}
      data-ask-area-tools="true"
      className="inline-flex shrink-0 items-center gap-0.5"
    >
      <AreaToolButton tool="brush" active={area.toolMode === 'brush'} unavailableReason={unavailableReason} />
    </div>
  );
}

const AREA_TOOLS = {
  brush: { Icon: BrushGlyph, label: ASK_AREA_COPY.brushToolLabel, short: ASK_AREA_COPY.brushToolShort, tooltip: ASK_AREA_COPY.brushToolTooltip },
} as const;

/**
 * One area tool. While it cannot be used (an object is being found, or an input method is composing) it stays a
 * focusable button with `aria-disabled`, so its tooltip and accessible name can say why; a native `disabled` button
 * takes no pointer or focus and Radix would never open the reason. A tool that is on says what to do in the hint below;
 * its tooltip (the chord, or the reason while the finder runs) stays shut so Esc reaches the marking.
 */
function AreaToolButton({ tool, active, unavailableReason }: {
  readonly tool: 'brush';
  readonly active: boolean;
  readonly unavailableReason: string | null;
}) {
  const { Icon, label, short, tooltip } = AREA_TOOLS[tool];
  const chord = ASK_AREA_TOOL_CHORDS[tool];
  const content = unavailableReason ?? askKeyTitle(tooltip, shortcutGlyphLabel(chord));
  return (
    <Tooltip content={content} side="top" {...(active ? { open: false } : {})}>
      <button
        type="button"
        data-ask-area-tool={tool}
        aria-label={unavailableReason === null ? label : `${label}. ${unavailableReason}`}
        aria-pressed={active}
        aria-disabled={unavailableReason !== null || undefined}
        aria-keyshortcuts={areaToolAriaKeys(chord)}
        className={toggleButtonClass(active)}
        onPointerEnter={warmQuickPick}
        onFocus={warmQuickPick}
        onClick={(event) => {
          if (unavailableReason !== null) return;
          toggleAskAreaToolMode(tool);
          if (event.detail === 0) focusAskAreaSurface();
        }}
      >
        <Icon size={14} armed={active} />
        <span className="group-has-[[data-ask-send-face=engine]]/tools:sr-only group-has-[[data-ask-composer-count]]/tools:sr-only">{short}</span>
      </button>
    </Tooltip>
  );
}

/**
 * The native title names the chord (`... (⌘⇧O)`); a focus-opened tooltip layer would take the first Escape,
 * which must cancel marking. `Cmd+Shift+O` as `aria-keyshortcuts`: the chord takes Cmd on a Mac and Ctrl elsewhere, so both are named. */
function areaToolAriaKeys(chord: string): string {
  const key = chord.split('+').pop() ?? '';
  return `Meta+Shift+${key} Control+Shift+${key}`;
}

function focusAskRequestBox(): void {
  document.querySelector<HTMLTextAreaElement>('textarea[data-ask-composer="true"]')?.focus({ preventScroll: true });
}

/** A keyboard press of Point or Brush moves focus to the photo, where arrow keys mark a box. */
function focusAskAreaSurface(): void {
  requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-ask-area-surface]')?.focus({ preventScroll: true }));
}

/**
 * Shows the `"This area"` chip when an area is marked and a short live instruction while an area
 * gesture is active; renders nothing when idle with no marked area so vertical chrome stays unchanged.
 */
export function AskAreaComposerBar({
  disabled = false,
  includeTools = false,
  onPictureInstead = null,
}: AskAreaComposerBarProps) {
  const openDocument = useDocumentExceptEffectPreview();
  const area = useActiveAskArea(openDocument);
  const draftShowing = useCanvasDraftPresent();
  const download = useAskAreaSelectorDownload();
  const finderQuestion = useAskAreaFinderQuestion();
  const cutoutFinderPrompt = useSyncExternalStore(subscribeAskCutoutFinderPrompt, readAskCutoutFinderPrompt, () => null);
  const cutoutFinderDownloading = useSyncExternalStore(subscribeAskCutoutFinderPrompt, readAskCutoutFinderDownloading, () => false);
  const areaFinderAsking = finderQuestion !== 'none' && finderQuestion !== 'without';
  const cutoutFinderShown = !areaFinderAsking && openDocument !== null && (cutoutFinderDownloading
    || (cutoutFinderPrompt !== null && cutoutFinderPrompt.documentId === openDocument.id && cutoutFinderPrompt.revision === openDocument.revision));
  const areaFinderShown = finderQuestion !== 'none' && !(finderQuestion === 'without' && cutoutFinderShown);
  const sendHeld = useAskAreaFinderSendHeld();
  const surfaceFocused = useAskAreaSurfaceFocused();
  // The chip, the tag on the photo and the outline light together while either name is hovered or focused.
  const areaLinked = useAskAreaLinked() !== null;
  const pickWarningState = useSyncExternalStore(subscribeAskAreaPickWarning, getAskAreaPickWarning, getAskAreaPickWarning);
  if (!openDocument) return null;

  const percent = download ? Math.floor((100 * download.loaded) / Math.max(1, download.total)) : 0;
  // Live hints (a download, a pending find or drag, keyboard marking) say what is happening now; the standing Point
  // and Brush hints are instructions that a warning about the mark may cover.
  const liveHint = download
    ? download.arriving ? ASK_AREA_COPY.selectorDownload(percent) : OBJECT_FINDER_STARTS
    : area.finding && finderQuestion !== 'ask'
    ? ASK_AREA_COPY.findingObject
    : area.pendingRequest !== null && area.toolMode !== 'idle'
      ? ASK_AREA_COPY.pendingDragHint(area.pendingRequest.prompt)
      : area.toolMode !== 'idle' && surfaceFocused
        ? (area.toolMode === 'point' ? ASK_AREA_COPY.keyboardPoint : ASK_AREA_COPY.keyboardMark)
        : null;
  const standingHint = liveHint !== null ? null
    : area.toolMode === 'point'
      ? ASK_AREA_COPY.pointHint
      : area.toolMode === 'brush'
        ? (area.hasArea ? null : ASK_AREA_COPY.brushHint)
        : null;
  const toolHint = liveHint ?? standingHint;
  // What leads the hint line: Ask's turning ring while the finder looks, the armed tool's glyph before its standing
  // instruction. A download has the hairline under the line for its progress, so nothing turns beside it as well.
  const hintLead = download ? null : area.finding ? 'busy' : standingHint !== null && area.toolMode !== 'idle' ? area.toolMode : null;
  const sizeNotice = !area.hasArea && askAreaClearedBySize(openDocument);
  // A Point pick that took the background, or found no clear subject, says so here before Send.
  const pickWarning = area.finding || pickWarningState === null ? null
    : askAreaPickWarningFor(pickWarningState, openDocument.id, askAreaWarningMark(area, openDocument.selection));
  const pickLine = pickWarning === 'background' ? ASK_AREA_COPY.pickBackground : pickWarning === 'unclear' ? ASK_AREA_COPY.pickUnclear
    : pickWarning === 'needs-connection' ? MODEL_START_COPY.message : null;
  // Any Ask mark (Point, Brush or the quick pick) that covers most of the photo says so before Send.
  const coversMost = pickLine === null && liveHint === null && area.source === 'ask' && askAreaMarkCoversMostOfPhoto(area.featheredMask);
  const warningLine = pickLine ?? (!coversMost ? null : draftShowing || area.toolMode === 'point' ? ASK_AREA_COPY.markCoversMostNoTag
    : area.toolMode === 'brush' ? ASK_AREA_COPY.markCoversMostWhileBrushing : ASK_AREA_COPY.markCoversMostOfPhoto);
  const shownHint = pickLine ?? liveHint ?? warningLine ?? standingHint ?? (sizeNotice ? ASK_AREA_COPY.clearedBySize : null);

  // With nothing to show the bar still mounts the mark menu: it owns the photo's right-click, which marks. The menu and
  // the photo's things keep their place when the bar comes and goes, so a tap on a thing never draws the row anew.
  const quiet = !includeTools && !area.hasArea && shownHint === null && finderQuestion === 'none' && !cutoutFinderShown && !sendHeld;

  return <>
    <Suspense fallback={null}><AskAreaPhotoTag disabled={disabled} /></Suspense>
    {quiet ? null : <div className="grid gap-1" data-ask-area-bar="true">
      {area.hasArea || includeTools ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {area.hasArea ? (
            <AskAreaChip
              // An editor selection's mask is feathered only when read; the chip must not be what reads it.
              mask={area.source === 'ask' ? area.featheredMask : null}
              width={openDocument.width}
              height={openDocument.height}
              source={area.source ?? 'ask'}
              disabled={disabled}
              // The × that took focus is gone; the request box gets it, as removing a reference photo does.
              onRemove={() => { clearAskMarkedArea(openDocument); focusAskRequestBox(); }}
              linked={areaLinked}
              onLinkChange={(on) => setAskAreaLinked(on ? 'chip' : null)}
              marking={area.toolMode !== 'idle'}
            />
          ) : null}
          {includeTools ? <AskAreaComposerTools disabled={disabled} /> : null}
        </div>
      ) : null}
      {areaFinderShown ? (
        <Suspense fallback={null}>
          <AskAreaFinderAsk photoKey={`${openDocument.id}:${openDocument.revision}`} onAnswered={focusAskRequestBox} />
        </Suspense>
      ) : null}
      {cutoutFinderShown ? (
        <Suspense fallback={null}>
          <AskCutoutFinderAsk photoKey={`${openDocument.id}:${openDocument.revision}`} onAnswered={focusAskRequestBox} />
        </Suspense>
      ) : null}
      {/* While the question is open, the line beside it says this. */}
      {sendHeld && finderQuestion !== 'ask' ? <p role="alert" className="text-[12px] leading-4 text-primary" data-ask-area-pick="send-held">{ASK_AREA_COPY.pickSendHeld}</p> : null}
      {shownHint ? (
        // "Finding object…" is said, not drawn: the photo already shows the find at the click, and a line appearing
        // for that second grows the composer and shoves the thread above it.
        <div className={shownHint === ASK_AREA_COPY.findingObject && !download ? 'sr-only' : 'flex flex-wrap items-center justify-between gap-2'}>
          {/* The first-run hint is a standing instruction, not news: only live hints are announced. */}
          <p role={warningLine !== null || toolHint !== null || sizeNotice ? 'status' : undefined} data-ask-area-hint="true" data-ask-area-pick-warning={pickWarning ?? (coversMost ? 'covers-most' : undefined)} className="flex min-w-0 items-start gap-1 text-[11px] leading-4 text-secondary">
            {shownHint !== pickLine && shownHint !== warningLine && hintLead !== null ? (
              <span aria-hidden="true" data-ask-area-hint-lead={hintLead} className="mt-0.5 inline-flex shrink-0">
                {hintLead === 'busy' ? <AskStatusGlyph state="pending" motion="orbit" size={12} className="text-ask" /> : hintLead === 'point' ? <PointGlyph size={12} /> : <BrushGlyph size={12} />}
              </span>
            ) : null}
            {shownHint}
          </p>
          {download ? (
            // The visible progress is the arc round the click on the photo; this one is for assistive technology.
            <span
              role="progressbar"
              data-ask-area-selector-progress="true"
              aria-label={ASK_AREA_COPY.selectorDownloadLabel}
              aria-valuemin={0}
              aria-valuemax={download.total}
              aria-valuenow={download.loaded}
              className="sr-only"
            />
          ) : null}
          {download ? (
            // The hairline under the hint fills with the download; the sheen shows it is alive while no byte is counted.
            <span aria-hidden="true" data-ask-area-selector-hairline="true" className="relative order-last -mt-1 block h-0.5 w-full basis-full overflow-hidden rounded-full bg-border">
              <span data-ask-area-selector-hairline-fill="true" className="block h-full w-full origin-left bg-[var(--ask)]" style={{ transform: `scaleX(${String(Math.min(100, Math.max(0, percent)) / 100)})`, transition: 'transform var(--motion-base) var(--ease-out)' }} />
              {percent === 0 || !download.arriving ? <SkeletonSheen /> : null}
            </span>
          ) : null}
          {download ? (
            <button
              type="button"
              data-ask-area-selector-cancel="true"
              title={download.arriving ? ASK_AREA_COPY.selectorCancelTooltip : undefined}
              className="btn btn-ghost focus-ring ask-focus-ring mo-press inline-flex min-h-5 items-center rounded px-1.5 py-0.5 text-[11px] font-medium leading-4 text-secondary hover:bg-button-fill hover:text-primary"
              onClick={() => download.cancel()}
            >
              {ASK_AREA_COPY.cancelPendingDrag}
            </button>
          ) : area.pendingRequest !== null && area.toolMode !== 'idle' ? (
            <span className="ml-auto inline-flex items-center gap-1">
              {onPictureInstead ? <Tooltip content={ASK_AREA_COPY.pictureInsteadTooltip} side="top">
                <button
                  type="button"
                  data-ask-area-picture-instead="true"
                  className="btn btn-ghost focus-ring ask-focus-ring mo-press inline-flex min-h-5 items-center rounded px-1.5 py-0.5 text-[11px] font-medium leading-4 text-primary hover:bg-button-fill"
                  onClick={onPictureInstead}
                >
                  {ASK_AREA_COPY.pictureInstead}
                </button>
              </Tooltip> : null}
              <button
                type="button"
                data-ask-area-cancel="true"
                className="btn btn-ghost focus-ring ask-focus-ring mo-press inline-flex min-h-5 items-center rounded px-1.5 py-0.5 text-[11px] font-medium leading-4 text-secondary hover:bg-button-fill hover:text-primary"
                onClick={() => cancelAskAreaPendingRequest()}
              >
                {ASK_AREA_COPY.cancelPendingDrag}
              </button>
            </span>
          ) : null}
        </div>
      ) : null}
    </div>}
    {/* Last, right above the words: the box grows upwards, so a tap that brings the chip leaves the row where it is. */}
    <Suspense fallback={null}><AskAreaThingsRow disabled={disabled} /></Suspense>
  </>;
}

/**
 * The composer's question while an area is active, so the box itself says the request is about that area;
 * null when there is none and the composer keeps its ordinary question.
 */
export function useAskAreaComposerQuestion(enabled: boolean): string | null {
  const openDocument = useDocumentExceptEffectPreview();
  const area = useActiveAskArea(enabled ? openDocument : null);
  return area.hasArea ? ASK_AREA_COPY.composerQuestion : null;
}
