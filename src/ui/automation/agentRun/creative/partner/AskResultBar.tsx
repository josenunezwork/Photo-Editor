import { createContext, Fragment, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type MutableRefObject, type PointerEvent, type ReactNode, type Ref } from 'react';
import { ASK_ARIA_KEYS, askKeyTitle } from '@/lib/shell/askKeys';
import { ASK_BARE_CROSS_PATH } from '@/ui/primitives/askGlyphs';
import { BEFORE_HOLD_MS } from '@/ui/primitives/beforeCompare';
import { ASK_COPY } from './askCopy';
import { AskTip } from './AskTip';
import { AskDraftBeforeGlyph, AskDraftDiscardGlyph, AskDraftKeepGlyph, AskKeepReadySheen } from './AskDraftBarGlyphs';
import { playAskDraftStatusSwap } from './askDraftBarMotion';
import { ASK_DRAFT_PARTS_COPY as PARTS_COPY } from './askDraftPartsCopy';
import { ASK_RESULT_BAR_COPY as COPY } from './askResultBarCopy';

/**
 * The amount's named value ("+23%"), read by the slider in the bar's amount seat, which draws it on its thumb. Null
 * when the bar's name already carries the amount, or the result has no single named value.
 */
export const AskResultAmountContext = createContext<string | null>(null);

/** A press on Before this long is a peek that ends on release; a shorter one is a click that stays. */
export const ASK_RESULT_BEFORE_HOLD_MS = BEFORE_HOLD_MS;

/** Compact the chrome from the bar's own width (at most 640 px, narrower beside the bottom-row controls). */
export function askResultBarLayout(width: number) {
  return {
    stacked: width < 440,
    lookBeside: width >= 480,
    slider: width >= 600 ? 112 : 88,
  };
}

/** The bar's own padding, border and column gap around its two columns. */
const BAR_CHROME_PX = 28;
/** About ten characters of the name; with less room the name takes its own row. */
const BAR_NAME_FLOOR_PX = 72;
/** A short name (about thirty characters) is never clipped: past this much room the name needs no row of its own. */
const BAR_NAME_SHORT_PX = 240;
/** The amount seat around its slider: the track's own padding, and room for the thumb's label at either end. */
const AMOUNT_SEAT_EXTRA_PX = 24;

/**
 * One row leaves the name too little room: `controls` is the right-hand group, `beside` what shares the name's row.
 * `nameWidth` is the name's own one-line width; a short name must fit whole, a long one needs only the floor.
 */
export function askResultBarNameSqueezed(bar: number, controls: number, beside: number, nameWidth = 0): boolean {
  const needed = Math.min(BAR_NAME_SHORT_PX, Math.max(BAR_NAME_FLOOR_PX, nameWidth));
  return bar > 0 && controls > 0 && bar - controls - BAR_CHROME_PX - beside < needed;
}

export function stripResultBarTrailingPeriod(name: string): string {
  return name.trim().replace(/(?<!\.\.)\.$/u, '');
}

/**
 * An amount on its own ("24 px", "45 px blocks", "+6%", "−0.5 EV", "+2.1°"). Ask names one edit as
 * "Pixelated, 45 px blocks", so the comma before an amount is inside that edit's name, not between edits.
 */
const BAR_AMOUNT = /^[+−-]?\d+(?:\.\d+)?\s*(?:px blocks|px|%|EV|°)$/u;
/** One edit whose amount ends in a word after its unit ("Pixelated, 96 px blocks"): short of room, the word goes first. */
const BAR_AMOUNT_NOUN = /^(.+,\s*[+−-]?\d+(?:\.\d+)?\s*(?:px|%|EV|°))\s+[^\s,;]+$/u;

/** The name as one line: whole when it fits, else its first change and how many more follow. */
export function askResultBarReply(name: string, overflow: boolean): string {
  const clean = stripResultBarTrailingPeriod(name);
  if (!overflow) return clean;
  const clauses: string[] = [];
  for (const part of clean.split(/[,;]\s*/u).filter(Boolean)) {
    if (clauses.length > 0 && BAR_AMOUNT.test(part)) clauses[clauses.length - 1] += `, ${part}`;
    else clauses.push(part);
  }
  if (clauses.length > 1) return `${clauses[0]} ${ASK_COPY.draftMoreParts(clauses.length - 1)}`;
  // Keep the number and its unit: "Pixelated, 96 px" reads right where "Pixelated, 96 …" lost the size.
  return BAR_AMOUNT_NOUN.exec(clean)?.[1] ?? clean;
}

/**
 * The bar's ghost actions and its one filled control: 28 px, 8 px radius; 44 px on a coarse pointer. Each presses in
 * with `mo-press` (0.97, 90 ms); reduced motion keeps the colour change only. Busy and refused controls are
 * `aria-disabled`, never natively disabled: a disabled button drops focus to the page, so its reason is read by nobody.
 */
const BAR_BUTTON_BASE = 'focus-ring mo-press inline-flex h-7 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded px-2.5 text-[12px] font-medium transition-colors duration-150 ease-pro [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11';
export const ASK_RESULT_BAR_GHOST_CLASS = `btn btn-ghost ${BAR_BUTTON_BASE} text-secondary hover:bg-button-fill hover:text-primary aria-pressed:bg-accent-surface-strong aria-pressed:text-primary`;
/** Keep also lifts 1 px under the pointer, as Send does, and clips the ready sheen that crosses it. */
export const ASK_RESULT_BAR_KEEP_CLASS = `btn btn-solid ${BAR_BUTTON_BASE} ask-focus-ring relative min-w-16 overflow-hidden bg-ask-action px-3 text-on-ask-action hover:bg-ask-action-hover motion-safe:[&:not([aria-disabled=true])]:hover:-translate-y-px`;

function useElementWidth(host: HTMLElement | null): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    if (!host) return undefined;
    const measure = () => setWidth(host.getBoundingClientRect().width);
    measure();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(host);
    return () => observer?.disconnect();
  }, [host]);
  return width;
}

/** What the bar says beside the name while something is true (checking, keeping, not kept). "Showing Before" is the bar's own. */
export interface AskResultBarStatus {
  /** A stable word for the state, read by tests and the status swap. */
  readonly kind: string;
  readonly text: string;
  /** A small mark before the words (the checking or keeping energy mark). */
  readonly mark?: ReactNode;
}

export interface AskResultBarBefore {
  /** The photo is shown without the result. The owner holds this; H and the owner's own keys may change it too. */
  readonly showing: boolean;
  /** A picture of the photo without the result is in hand. */
  readonly available: boolean;
  readonly onChange: (showing: boolean) => void;
  /** An inspection of the same comparison (the 1:1 loupe's glyph), joined to Before. */
  readonly inspect?: ReactNode;
}

export interface AskResultBarDiscard {
  readonly onDiscard: () => void;
  /** Discard is busy or refused for now. */
  readonly disabled?: boolean;
}

export interface AskResultBarKeep {
  readonly onKeep: () => void;
  readonly canKeep: boolean;
  /** Why Keep waits or is refused, in the owner's words; its tooltip while Keep is off. */
  readonly reason?: string | null;
  /** A Keep is settling: the bar holds the rows it has. */
  readonly pending?: boolean;
  readonly checking?: boolean;
  /** Nothing to keep (the result is the photo again): Keep keeps its seat and is not shown. */
  readonly hidden?: boolean;
  /** The bar has just taken the seat of a pill: a press aimed at its Undo or Bring Back must not keep or discard. */
  readonly seatHeld?: 'held' | false;
  /** Counts Keep's ready beats; each new value above zero draws the tick and crosses the sheen once. */
  readonly beat?: number;
  /** Hovering or focusing Keep, so the owner can hold back anything that would move it. */
  readonly onInteractionChange?: (interacting: boolean) => void;
}

/** One unkept change among several on the photo. */
export interface AskResultBarPart {
  readonly key: string;
  readonly name: string;
  /** Takes this one change off the result; drawn once parts are removable. */
  readonly onRemove?: () => void;
}

export interface AskResultBarProps {
  /** The bar's accessible name. */
  readonly label: string;
  /** What changed, in one line. */
  readonly name: string;
  readonly status?: AskResultBarStatus | null;
  /** The amount control, only when the result can be scaled. */
  readonly amount?: ReactNode;
  /** What the amount scales, when that is not what the bar names (an earlier look): its short and full words. */
  readonly amountOf?: Readonly<{ short: string; full: string }> | null;
  readonly before: AskResultBarBefore;
  readonly discard: AskResultBarDiscard;
  readonly keep: AskResultBarKeep;
  /** Stacked over the bar, furthest from it: the versions strip, the refine row. */
  readonly above?: ReactNode;
  /** The versions strip: stacked furthest from the bar, or beside it (`sideRoom`). */
  readonly versions?: ReactNode;
  /** Pixels free on each side of the bar. Given, the strip stands right of the bar and `above` left of it, off the photo. */
  readonly sideRoom?: number | null;
  /** Without side room: how wide the stack may be. Given, the strip stands beside the line and `above`; else all share the bar's own width, one under another. */
  readonly stackRoom?: number | null;
  /** At most one line next to the bar: what to check, with spend and "0 pixels changed outside" at its end. */
  readonly checkLine?: Readonly<{ text: string; end?: ReactNode }> | null;
  /** Several unkept changes. With one or none the bar shows `name`. */
  readonly parts?: readonly AskResultBarPart[];
  /** Enter in an empty Ask box keeps: Keep carries a small ↵ cap. */
  readonly enterKeeps?: boolean;
  /** The Kept or Discarded pill, which takes the bar's seat in place of the bar. */
  readonly settled?: ReactNode;
  /** Which side of the bar the stack sits on; `below` for a bar pinned to the top of the photo. */
  readonly stackSide?: 'above' | 'below';
  /** The bar's seat: position classes and inline placement from the surface that mounts it. */
  readonly className?: string;
  readonly style?: CSSProperties;
  /** Extra `data-*` hooks on the bar's root (the surface's own name for it). */
  readonly rootProps?: Readonly<Record<`data-${string}`, string | undefined>>;
  readonly rootRef?: Ref<HTMLElement>;
}

function assignRef(ref: Ref<HTMLElement> | undefined, node: HTMLElement | null): void {
  if (typeof ref === 'function') ref(node);
  else if (ref) (ref as MutableRefObject<HTMLElement | null>).current = node;
}

/**
 * The one bar under a result, whatever made it: `[what changed] [amount] · Before · Discard · Keep`, always in that
 * order, with Keep the only filled control. Presentational: Keep, Discard and Before call the handlers they are given.
 * It measures its own width to drop words and stack, and never changes height for its status or its stack, which
 * floats beside it, so the photo's fit does not move while a result is judged.
 */
export function AskResultBar({ label, name, status = null, amount = null, amountOf = null, before, discard, keep, above = null, versions = null, sideRoom = null, stackRoom = null, checkLine = null, parts,
  enterKeeps = false, settled = null, stackSide = 'above', className = 'relative', style, rootProps, rootRef }: AskResultBarProps) {
  const [section, setSection] = useState<HTMLElement | null>(null);
  const rootRefLatest = useRef(rootRef);
  rootRefLatest.current = rootRef;
  const setRoot = useCallback((node: HTMLElement | null) => { setSection(node); assignRef(rootRefLatest.current, node); }, []);
  const activeParts = parts && parts.length > 1 ? parts : null;
  const partCount = activeParts ? activeParts.length : 0;
  const shownName = activeParts ? PARTS_COPY.partsJoined(activeParts.map(part => part.name)) : name;
  const collapsedMiddle = activeParts && activeParts.length > 3 ? activeParts.slice(1, -2) : [];
  const [morePartsOpen, setMorePartsOpen] = useState(false);
  const morePartsId = useId();
  const morePartsRef = useRef<HTMLDivElement | null>(null);
  const morePartsToggleRef = useRef<HTMLButtonElement | null>(null);
  const hasAmount = amount !== null && amount !== undefined && amount !== false;
  const barWidth = useElementWidth(section);
  const widthLayout = askResultBarLayout(barWidth);
  // From the bar's width alone, never from the controls' own, so dropping the two words cannot chase the layout.
  const glyphOnly = barWidth > 0 && widthLayout.stacked;
  const [controls, setControls] = useState<HTMLElement | null>(null);
  const [nameSqueezed, setNameSqueezed] = useState(false);
  const settling = useRef(false);
  const settlingNow = keep.pending === true || before.showing;
  settling.current = settlingNow;
  // The look's name beside the slider takes its room from the slider, so it seldom costs the name its row.
  const layout = { ...widthLayout, stacked: nameSqueezed || widthLayout.stacked, slider: amountOf ? 88 : widthLayout.slider };
  const statusId = useId();
  const visibleNameRef = useRef<HTMLElement | null>(null);
  const fullNameRef = useRef<HTMLSpanElement | null>(null);
  const [nameOverflow, setNameOverflow] = useState(false);
  const nameOverflowRef = useRef(false);
  const isSettled = settled !== null && settled !== undefined && settled !== false;
  useEffect(() => {
    if (collapsedMiddle.length === 0 || isSettled) setMorePartsOpen(false);
  }, [collapsedMiddle.length, isSettled]);
  useEffect(() => {
    if (!morePartsOpen) return undefined;
    const onPointerDown = (event: globalThis.PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && morePartsRef.current?.contains(target)) return;
      setMorePartsOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [morePartsOpen]);
  const hasParts = activeParts !== null;
  useLayoutEffect(() => {
    const full = fullNameRef.current;
    const visible = visibleNameRef.current;
    const setOverflow = (next: boolean) => { if (next !== nameOverflowRef.current) { nameOverflowRef.current = next; setNameOverflow(next); } };
    if (!full || !visible || hasParts) {
      setOverflow(false);
      return undefined;
    }
    // One line: the full name, unwrapped, against the room the visible name has.
    const measure = () => setOverflow(visible.clientWidth > 0 && full.scrollWidth > visible.clientWidth);
    measure();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(visible);
    observer?.observe(full);
    return () => observer?.disconnect();
  }, [section, shownName, hasParts, layout.stacked, layout.slider, isSettled]);
  // The loupe's glyph or a wide amount can leave a one-row bar no room for the name, which then read as a single
  // letter. The room is worked out from the fixed-size parts, which do not change when the bar stacks (the stacked
  // controls keep their own width), so the layouts cannot chase each other.
  const hasInspect = before.inspect !== null && before.inspect !== undefined && before.inspect !== false;
  useLayoutEffect(() => {
    const visible = visibleNameRef.current;
    if (!section || !controls || !visible) return undefined;
    const measure = () => {
      // A Keep settling, or Before shown, changes what the bar says for a moment. Restacking for that made the bar
      // taller and re-zoomed the photo as it was being kept or compared; the bar holds the rows it had.
      if (settling.current) return;
      let beside = 0;
      for (const child of Array.from(visible.parentElement?.children ?? [])) if (child !== visible) beside += (child as HTMLElement).offsetWidth + 8;
      setNameSqueezed(askResultBarNameSqueezed(section.getBoundingClientRect().width, controls.offsetWidth, beside, fullNameRef.current?.scrollWidth ?? 0));
    };
    measure();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(section);
    observer?.observe(controls);
    return () => observer?.disconnect();
    // `settlingNow`: a resize while the rows were held was skipped, and nothing resizes again once the hold ends (a bar
    // brought back stayed two rows after its "Finding edges…" label had gone), so the hold's end measures once more.
  }, [section, controls, hasInspect, hasAmount, shownName, widthLayout.slider, settlingNow]);
  // The status words fade in when the bar's state changes, so checking to keeping does not blink.
  // Before shown is the bar's own state to say, whoever mounts it; only a check or a Keep in flight outranks it.
  const said: AskResultBarStatus | null = before.showing && keep.pending !== true && keep.checking !== true
    ? { kind: 'before', text: COPY.showingBefore } : status;
  const statusLineRef = useRef<HTMLParagraphElement>(null);
  const statusKind = said?.kind ?? null;
  const statusKindShown = useRef<string | null | undefined>(undefined);
  const statusSwap = useRef<Animation | null>(null);
  useLayoutEffect(() => {
    const previous = statusKindShown.current;
    statusKindShown.current = statusKind;
    if (previous === undefined || previous === statusKind || statusKind === null) return;
    statusSwap.current?.cancel();
    statusSwap.current = playAskDraftStatusSwap(statusLineRef.current);
  });

  const showingRef = useRef(before.showing);
  showingRef.current = before.showing;
  const beforeChangeRef = useRef(before.onChange);
  beforeChangeRef.current = before.onChange;
  const keepHoverRef = useRef(false);
  const keepFocusRef = useRef(false);
  const keepInteractionRef = useRef(keep.onInteractionChange);
  keepInteractionRef.current = keep.onInteractionChange;
  const reportKeepInteraction = () => { keepInteractionRef.current?.(keepHoverRef.current || keepFocusRef.current); };
  // Before never outlives the bar, shown by a click or by a hold.
  useEffect(() => () => {
    if (showingRef.current) beforeChangeRef.current(false);
    if (keepHoverRef.current || keepFocusRef.current) {
      keepHoverRef.current = false;
      keepFocusRef.current = false;
      keepInteractionRef.current?.(false);
    }
  }, []);

  // One press on Before, by pointer or key: where it began, and whether Before was already shown when it did.
  const press = useRef<{ at: number; wasShowing: boolean } | null>(null);
  const beforeUsable = before.available && keep.pending !== true;
  const beginPress = () => {
    if (press.current || !beforeUsable && !showingRef.current) return;
    press.current = { at: performance.now(), wasShowing: showingRef.current };
    if (!showingRef.current) before.onChange(true);
  };
  /** A press that began with Before shown puts the result back; a hold ends its peek; a click leaves Before shown. */
  const endPress = (cancelled = false) => {
    const current = press.current;
    press.current = null;
    if (!current) return;
    if (current.wasShowing || cancelled || performance.now() - current.at >= ASK_RESULT_BEFORE_HOLD_MS) {
      if (showingRef.current) before.onChange(false);
    }
  };
  const beforePointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button > 0) return;
    event.preventDefault();
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* A synthetic pointer has no capture; release still ends the press. */ }
    beginPress();
  };
  const beforeKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== ' ' && event.key !== 'Enter') return;
    event.preventDefault();
    if (!event.repeat) beginPress();
  };
  const beforeKeyUp = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== ' ' && event.key !== 'Enter') return;
    event.preventDefault();
    endPress();
  };
  // A click with no pointer or key behind it (a screen reader's activation) toggles; the others were handled above.
  const beforeClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (event.detail !== 0 || press.current) return;
    if (showingRef.current) before.onChange(false);
    else if (beforeUsable) before.onChange(true);
  };

  if (isSettled) {
    return <div ref={setRoot} data-ask-result-bar="settled" {...rootProps} style={style}
      className={`pointer-events-none flex items-end justify-end ${className}`}>{settled}</div>;
  }

  const keepOff = !keep.canKeep || before.showing;
  const removeDisabled = keep.pending === true || discard.disabled === true;
  const hasCheck = checkLine !== null && (checkLine.text.length > 0 || checkLine.end !== undefined && checkLine.end !== null && checkLine.end !== false);
  const hasVersions = versions !== null && versions !== undefined && versions !== false;
  const beside = sideRoom !== null;
  const hasRow = above !== null && above !== undefined && above !== false;
  const hasAbove = !beside && (hasVersions || hasRow);
  const inRow = !beside && stackRoom !== null;
  const check = hasCheck && checkLine ? <div data-ask-result-check="true" data-general-image-pill-avoid="true"
    className={`pointer-events-auto flex min-w-0 flex-wrap items-start gap-x-2 rounded-floating border border-border floating-material px-3 py-1 text-[11px] leading-4 text-primary shadow-md shadow-black/30 ${checkLine.text ? '' : 'ml-auto w-max max-w-full'}`}>
    {/* The sentence comes first: on a narrow bar what stands beside it goes to the next line. */}
    {checkLine.text ? <p data-ask-result-check-text="true" className="min-w-0 shrink grow basis-48">{checkLine.text}</p> : null}
    {checkLine.end !== undefined && checkLine.end !== null && checkLine.end !== false
      ? <div data-ask-result-check-end="true" className="ml-auto flex min-w-0 max-w-full flex-wrap items-center gap-x-2 whitespace-nowrap text-secondary">{checkLine.end}</div> : null}
  </div> : null;
  const renderPartChip = (part: AskResultBarPart, isNewest: boolean) => <span key={part.key} data-ask-result-draft-part={part.key}
    data-ask-result-part-newest={isNewest ? 'true' : undefined}
    className="inline-flex min-w-0 items-center gap-0.5">
    <span className="min-w-0 truncate">{part.name}</span>
    {/* First cut: only the newest unkept part offers × (sends the existing newest-request withdrawal). */}
    {isNewest && part.onRemove ? <button type="button" data-ask-result-part-remove={part.key}
      aria-label={PARTS_COPY.removePart(part.name)} title={PARTS_COPY.removePart(part.name)}
      aria-disabled={removeDisabled || undefined}
      onClick={() => {
        if (removeDisabled) return;
        part.onRemove?.();
        // The × that took focus leaves with the part; the request box gets it, as removing a reference photo does.
        document.querySelector<HTMLTextAreaElement>('textarea[data-ask-composer="true"]')?.focus({ preventScroll: true });
      }}
      className="btn btn-ghost btn-hit focus-ring mo-press inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary">
      <svg aria-hidden="true" focusable="false" width={10} height={10} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
        <path d={ASK_BARE_CROSS_PATH} />
      </svg>
    </button> : null}
  </span>;
  const partSep = (key: string) => <span key={key} aria-hidden="true" className="shrink-0 text-secondary">·</span>;
  return <section ref={setRoot} tabIndex={-1} aria-label={label} data-ask-result-bar="true" {...rootProps}
    style={{ ...style, '--ask-strength-slider-width': `${layout.slider}px` } as CSSProperties}
    className={`group/askbar pointer-events-auto grid focus-ring items-center gap-x-2 gap-y-1 rounded-floating border border-border floating-material pl-3 pr-1.5 shadow-xl shadow-black/20 ${layout.stacked ? 'min-h-10 py-1.5 grid-cols-1' : 'min-h-9 py-[3px] grid-cols-[minmax(0,1fr)_auto]'} ${className}`}>
    <div className="flex min-w-0 items-center gap-2" data-ask-result-part="name" data-ask-name-truncated={nameOverflow || undefined}>
      {activeParts ? <div ref={node => { visibleNameRef.current = node; }} data-ask-draft-name="true" data-ask-result-parts={String(partCount)} title={shownName}
        className="relative flex min-w-0 items-center gap-1 text-[12px] font-medium leading-4 text-primary">
        <span ref={fullNameRef} aria-hidden="true" data-ask-full-draft-name="true"
          className="pointer-events-none invisible absolute left-0 top-0 whitespace-nowrap">{shownName}</span>
        {collapsedMiddle.length === 0 ? activeParts.map((part, index) => <Fragment key={part.key}>
          {index > 0 ? partSep(`sep-${part.key}`) : null}
          {renderPartChip(part, index === activeParts.length - 1)}
        </Fragment>) : <>
          {renderPartChip(activeParts[0]!, false)}
          {partSep('sep-before-more')}
          <div ref={morePartsRef} className="relative inline-flex shrink-0 items-center">
            <button ref={morePartsToggleRef} type="button" data-ask-result-parts-more="true"
              aria-expanded={morePartsOpen} aria-controls={morePartsId}
              aria-label={PARTS_COPY.morePartsLabel(collapsedMiddle.length)} title={PARTS_COPY.morePartsLabel(collapsedMiddle.length)}
              onClick={() => setMorePartsOpen(open => !open)}
              onKeyDown={event => {
                if (!morePartsOpen || event.key !== 'Escape' || event.nativeEvent.isComposing) return;
                event.preventDefault();
                event.stopPropagation();
                setMorePartsOpen(false);
              }}
              className="btn btn-ghost focus-ring mo-press numeric inline-flex h-5 shrink-0 items-center rounded px-1 text-[11px] font-medium leading-4 text-secondary hover:bg-button-fill hover:text-primary">
              {PARTS_COPY.moreParts(collapsedMiddle.length)}
            </button>
            {morePartsOpen ? <div id={morePartsId} role="region" aria-label={PARTS_COPY.morePartsRegion} data-ask-result-parts-list="true"
              onKeyDown={event => {
                if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
                event.preventDefault();
                event.stopPropagation();
                setMorePartsOpen(false);
                morePartsToggleRef.current?.focus();
              }}
              className={`absolute left-0 z-[12] min-w-36 max-w-64 rounded-floating border border-hairline floating-material p-1 shadow-floating ${stackSide === 'below' ? 'top-full mt-1.5' : 'bottom-full mb-1.5'}`}>
              <ul className="grid gap-0.5 text-[12px] leading-4 text-primary">
                {collapsedMiddle.map(part => <li key={part.key} data-ask-result-hidden-part={part.key} className="truncate px-2 py-1">{part.name}</li>)}
              </ul>
            </div> : null}
          </div>
          {partSep('sep-after-more')}
          {renderPartChip(activeParts[activeParts.length - 2]!, false)}
          {partSep('sep-newest')}
          {renderPartChip(activeParts[activeParts.length - 1]!, true)}
        </>}
      </div> : <p ref={node => { visibleNameRef.current = node; }} className="relative min-w-0 truncate text-[12px] font-medium leading-4 text-primary" data-ask-draft-name="true" title={shownName}>
        <span ref={fullNameRef} aria-hidden="true" data-ask-full-draft-name="true"
          className="pointer-events-none invisible absolute left-0 top-0 whitespace-nowrap">{shownName}</span>
        <span aria-hidden={nameOverflow || undefined}>{askResultBarReply(shownName, nameOverflow)}</span>
        {nameOverflow ? <span className="sr-only">{shownName}</span> : null}
      </p>}
      {/* Said only while true, in the name's trailing room: a result at rest is named and nothing else. */}
      {said ? <p ref={statusLineRef} id={statusId} className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[11px] leading-4 text-secondary"
        data-ask-draft-status={said.kind}>{said.mark ?? null}{said.text}</p> : null}
      {/* The look's name has only the room left over: any shrinking shared with the name, even a fraction of a pixel, cuts that short. */}
      {amountOf && hasAmount && !layout.lookBeside ? <p aria-hidden="true" data-ask-strength-look="true" title={amountOf.full}
        className="min-w-0 flex-1 truncate text-[11px] leading-4 text-secondary">{amountOf.full}</p> : null}
    </div>
    <div ref={setControls} data-glyphs={glyphOnly || undefined} className={`group/controls flex shrink-0 items-center gap-1 ${layout.stacked ? 'justify-end justify-self-end' : ''}`} data-ask-draft-controls="true">
      {amountOf && hasAmount && layout.lookBeside ? <span aria-hidden="true" data-ask-strength-look="true" title={amountOf.full}
        className="max-w-24 shrink-0 truncate text-[11px] leading-4 text-secondary">{amountOf.short}</span> : null}
      {hasAmount ? <>
        <div data-ask-result-part="amount" data-ask-strength-seat="true" className="flex h-7 shrink-0 items-center justify-center"
          style={{ minWidth: layout.slider + AMOUNT_SEAT_EXTRA_PX }}>{amount}</div>
        <span aria-hidden="true" data-ask-result-rule="true" className="mx-0.5 h-4 w-px shrink-0 bg-border" />
      </> : null}
      <span data-ask-result-part="before" className="inline-flex shrink-0 items-center gap-0.5">
        <AskTip content={askKeyTitle(before.showing ? COPY.beforeBackTip : COPY.beforeTip, ASK_ARIA_KEYS.before)}><button type="button" className={ASK_RESULT_BAR_GHOST_CLASS}
          aria-pressed={before.showing} aria-disabled={!beforeUsable && !before.showing || undefined} aria-keyshortcuts={ASK_ARIA_KEYS.before}
          onPointerDown={beforePointerDown} onPointerUp={() => endPress()} onPointerCancel={() => endPress(true)}
          onLostPointerCapture={() => endPress(true)} onBlur={() => endPress(true)}
          onKeyDown={beforeKeyDown} onKeyUp={beforeKeyUp} onClick={beforeClick} onContextMenu={event => event.preventDefault()}>
          <AskDraftBeforeGlyph holding={before.showing} /><span className={glyphOnly ? 'sr-only' : undefined}>{ASK_COPY.before}</span></button></AskTip>
        {before.inspect ?? null}
      </span>
      <AskTip content={askKeyTitle(ASK_COPY.discard, 'Esc')}><button type="button" className={ASK_RESULT_BAR_GHOST_CLASS} data-ask-result-part="discard"
        aria-disabled={discard.disabled || Boolean(keep.seatHeld) || undefined} data-swap-held={keep.seatHeld && !discard.disabled ? 'true' : undefined} aria-keyshortcuts={ASK_ARIA_KEYS.discard}
        onClick={() => { if (!discard.disabled && !keep.seatHeld) discard.onDiscard(); }}>
        <AskDraftDiscardGlyph /><span className={glyphOnly ? 'sr-only' : undefined}>{ASK_COPY.discard}</span></button></AskTip>
      {/* Last, spaced from Discard so a misplaced click cannot take its neighbour, and the only filled control. Its
          label never changes, so its place never moves; the words beside the name say when it is checking or keeping.
          With nothing to keep it is not shown but keeps its seat, so the bar does not reflow as an amount passes zero. */}
      <AskTip content={before.showing ? COPY.keepWhileBefore : !keep.canKeep && keep.reason ? keep.reason : askKeyTitle(partCount > 1 ? PARTS_COPY.keepCountTip(partCount) : ASK_COPY.keep, COPY.keepKeys(ASK_ARIA_KEYS.keep, enterKeeps))}><button type="button"
        className={`${ASK_RESULT_BAR_KEEP_CLASS} ml-1.5`} data-ask-result-part="keep" data-ask-keep="bar" data-ask-keep-checking={keep.checking ? 'true' : undefined}
        data-ask-keep-ready-beat={keep.beat !== undefined && keep.beat > 0 ? keep.beat : undefined}
        aria-disabled={keepOff || Boolean(keep.seatHeld) || undefined} data-swap-held={keep.seatHeld && !keepOff ? 'true' : undefined} aria-describedby={said ? statusId : undefined}
        aria-keyshortcuts={enterKeeps ? `${ASK_ARIA_KEYS.keep} Enter` : ASK_ARIA_KEYS.keep}
        onClick={() => { if (!keepOff && !keep.seatHeld) keep.onKeep(); }} style={keep.hidden ? { visibility: 'hidden' } : undefined}
        onPointerEnter={() => { keepHoverRef.current = true; reportKeepInteraction(); }}
        onPointerLeave={() => { keepHoverRef.current = false; reportKeepInteraction(); }}
        onFocus={() => { keepFocusRef.current = true; reportKeepInteraction(); }}
        onBlur={() => { keepFocusRef.current = false; reportKeepInteraction(); }}>
        <AskKeepReadySheen beat={keep.beat ?? 0} /><AskDraftKeepGlyph beat={keep.beat ?? 0} />
        <span>{ASK_COPY.keep}</span>
      </button></AskTip>
    </div>
    {beside && above ? <div data-ask-result-beside="refine" data-general-image-pill-avoid="true" className={`pointer-events-auto absolute right-full mr-1.5 flex justify-end [&>*]:w-auto ${stackSide === 'below' ? 'top-0' : 'bottom-0'}`} style={{ width: sideRoom }}>{above}</div> : null}
    {beside && hasVersions ? <div data-ask-result-beside="versions" data-general-image-pill-avoid="true" className={`pointer-events-auto absolute left-full ml-1.5 flex min-w-0 ${stackSide === 'below' ? 'top-0' : 'bottom-0'}`} style={{ width: sideRoom }}>{versions}</div> : null}
    {/* Beside the bar, never inside it: the bar keeps its height, and so the photo keeps its fit. In a row it is no taller
        than the drafts; one under another it ran over the photo. A line longer than the bar runs on past its left edge. */}
    {!hasAbove && !check ? null : inRow ? <div data-ask-result-stack={stackSide}
      className={`pointer-events-none absolute z-[10] flex justify-center gap-1.5 ${stackSide === 'below' ? 'top-full mt-1.5 items-start' : 'bottom-full mb-1.5 items-end'}`}
      style={{ width: stackRoom, left: `calc(50% - ${String(stackRoom / 2)}px)` }}>
      {hasVersions ? <div data-general-image-pill-avoid="true" className="pointer-events-auto shrink-0">{versions}</div> : null}
      {check || hasRow ? <div className={`flex min-w-0 gap-1.5 ${stackSide === 'below' ? 'flex-col' : 'flex-col-reverse'} ${hasVersions ? 'items-start' : 'items-center'}`}>
        {check}{hasRow ? <div data-general-image-pill-avoid="true" className="pointer-events-auto max-w-full [&>*]:w-auto">{above}</div> : null}</div> : null}
    </div> : <div data-ask-result-stack={stackSide}
      className={`pointer-events-none absolute right-0 z-[10] flex gap-1.5 ${beside ? 'w-max min-w-full' : 'left-0'} ${stackSide === 'below' ? 'top-full mt-1.5 flex-col-reverse' : 'bottom-full mb-1.5 flex-col'}`}
      style={beside ? { maxWidth: `calc(100% + ${String(sideRoom)}px)` } : undefined}>
      {hasAbove ? <div data-ask-result-above="true" data-general-image-pill-avoid="true" className={`pointer-events-auto flex min-w-0 items-center justify-center gap-1.5 ${stackSide === 'below' ? 'flex-wrap [&>*]:w-auto' : 'flex-col'}`}>{versions}{above}</div> : null}
      {check}
    </div>}
  </section>;
}
