import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';

import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { flushSync } from 'react-dom';

import { shortcutGlyphLabel } from '@/lib/shell/shortcutLabels';

import { TOOLTIP_GAP, type TooltipPlacement, type TooltipSide, placeTooltip } from './tooltipPlacement';
import { firstClause, keyCaps, splitTooltipShortcut } from './tooltipShortcut';

interface TooltipProps {
  children: ReactNode;
  /** With nothing to say (null, undefined, '') no tooltip opens, so a caller can pass only its refusal. */
  content: ReactNode;
  /** One quiet line under the name: what the control does. Only the first clause of a longer hint is shown. */
  detail?: string;
  /** A quieter line under `detail`, shown whole: what else the control offers (the tools behind a held button). */
  more?: string;
  /** Optional keyboard shortcut, shown as a chip after the text (for example "Ctrl+Z"). Text ending in "(Esc)" or "(Cmd+Z)" gets the same chip. */
  shortcut?: string;
  /** The text may end in a one-letter key, "Keep (K)". Never set it on text ending in a name a person typed. */
  letterKeys?: boolean;
  /** Where it opens when that covers no neighbour of the trigger (see `placeTooltip`). */
  side?: TooltipSide;
  /** Controlled state, for a caller that must veto an open (see Dialog's close button). */
  open?: boolean;
  /** For informational "?" / "i" buttons: pressing toggles the tip open alongside hover and focus. */
  openOnPress?: boolean;
  onOpenChange?: (open: boolean) => void;
}

const ProviderPresent = createContext(false);

/** Long enough that a pointer crossing a toolbar opens nothing; one that rests gets its answer. */
export const TOOLTIP_DELAY_MS = 350;

/** After one tooltip has shown, its neighbours open with no delay for this long (delay grouping). */
export const TOOLTIP_GROUP_WINDOW_MS = 1000;

/**
 * The app mounts one of these at its root (src/App.tsx). A Tooltip rendered with no provider above it (a test, a
 * lazily mounted surface) wraps itself in a local one rather than throwing, so no caller has to carry its own.
 */
export function TooltipProvider(props: ComponentProps<typeof TooltipPrimitive.Provider>) {
  // A press belongs to the app it was made in, not to the next one mounted.
  useEffect(() => () => { focusCarried = true; }, []);
  return <ProviderPresent.Provider value><TooltipPrimitive.Provider skipDelayDuration={TOOLTIP_GROUP_WINDOW_MS} {...props} /></ProviderPresent.Provider>;
}

/** A menu button, or a select, whose list is open: the bubble would lie over the list. */
function hasExpandedMenu(trigger: HTMLElement | null): boolean {
  return trigger?.getAttribute('aria-expanded') === 'true'
    && (trigger.getAttribute('aria-haspopup') === 'menu' || trigger.getAttribute('role') === 'combobox');
}

/** The keys that carry the focus along. A modifier held for one of them says nothing yet. */
const FOCUS_KEYS = new Set(['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'F6']);
const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta']);
/**
 * Whether the last thing pressed was a key that carries the focus along. After any other key, or a click, a control that gets
 * the focus got it from the app: a dialog that closed hands it back to its button, a panel that opened gives it to its first
 * control. A bubble nobody asked for would cover the controls beside it until the next blur. True until the first press.
 */
let focusCarried = true;
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', event => {
    if (MODIFIER_KEYS.has(event.key)) return;
    // In a menu a letter carries the focus to the row that starts with it.
    const jumps = event.key.length === 1 && event.key !== ' ' && document.activeElement?.closest('[role="menu"]') != null;
    focusCarried = jumps || FOCUS_KEYS.has(event.key);
  }, true);
  window.addEventListener('pointerdown', () => { focusCarried = false; }, true);
}

/**
 * Focus the app moved after a click (a closed panel hands it back to its button) says nothing: that bubble would sit
 * over the controls beside it until the next blur. Keyboard focus and a pointer at rest still open it.
 */
function focusedWithoutKeys(trigger: HTMLElement | null): boolean {
  if (!trigger || document.activeElement !== trigger) return false;
  try { return !trigger.matches(':focus-visible') && !trigger.matches(':hover'); } catch { return false; }
}

/** Drops the last bubble shown, at once: two fading over each other read as one smeared one. */
let dropShown: (() => void) | null = null;

export function Tooltip(props: TooltipProps) {
  return useContext(ProviderPresent) ? <TooltipRoot {...props} /> : <TooltipProvider><TooltipRoot {...props} /></TooltipProvider>;
}

function TooltipRoot({ children, content, detail, letterKeys = false, more, onOpenChange, open, openOnPress = false, shortcut, side = 'right' }: TooltipProps) {
  const written = !shortcut && typeof content === 'string' ? splitTooltipShortcut(content, letterKeys) : null;
  const silent = content === null || content === undefined || content === '' || content === false;
  const words = written?.text ?? content;
  const chord = written?.shortcut ?? shortcut;
  const keys = chord ? shortcutGlyphLabel(chord) : undefined;
  const [trigger, setTrigger] = useState<HTMLElement | null>(null);
  // Read at open time: a panel focused as it mounts opens before Radix holds this render's callback.
  const triggerNow = useRef<HTMLElement | null>(null);
  const attachTrigger = useCallback((node: HTMLElement | null) => { triggerNow.current = node; setTrigger(node); }, []);
  const [internalOpen, setInternalOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  // A press (a scrub, a held brush button, a right-click) leaves Radix's hover delay running, and the bubble would then
  // open under the drag or over the context menu. It stays shut until the pointer leaves.
  const pressed = useRef(false);
  const [placement, setPlacement] = useState<TooltipPlacement | null>(null);
  // Measured as the bubble mounts, so it is painted once, in its final place.
  const placeBubble = useCallback((bubble: HTMLElement | null) => {
    if (!bubble || !triggerNow.current) return;
    const next = placeTooltip(triggerNow.current, bubble, side);
    // Radix hands the ref over again on every render: the same answer must not cause another.
    setPlacement((now) => now?.side === next.side && now.offset === next.offset ? now : next);
  }, [side]);
  const [menuExpanded, setMenuExpanded] = useState(false);
  // The same for an open from just before the hold: Radix never reports the blur or leave that ended it meanwhile.
  useLayoutEffect(() => {
    if (open === false) {
      setInternalOpen(false);
      setPinned(false);
    } else if (open === true) {
      pressed.current = false;
      setYielded(false);
    }
  }, [open]);

  useLayoutEffect(() => {
    if (!trigger) return;
    let wasExpanded = false;
    const syncMenu = () => {
      const expanded = hasExpandedMenu(trigger);
      // A menu hands the focus back as it closes, whichever key closed it.
      if (wasExpanded && !expanded) focusCarried = false;
      wasExpanded = expanded;
      setMenuExpanded(expanded);
      if (expanded) setInternalOpen(false);
    };
    syncMenu();
    // Menu triggers can open on pointer-down before Tooltip's click handler runs.
    // Read the real trigger state so delayed hover and focus cannot reopen over the menu.
    const observer = new MutationObserver(syncMenu);
    observer.observe(trigger, { attributes: true, attributeFilter: ['aria-expanded', 'aria-haspopup'] });
    return () => observer.disconnect();
  }, [trigger]);

  const shown = !silent && !menuExpanded && (open ?? (pinned || internalOpen));
  const inMenu = trigger?.closest('[role="menu"]') != null;
  const inLayer = inMenu || trigger?.closest('[role="dialog"], [role="alertdialog"]') != null;
  const [yielded, setYielded] = useState(false);
  const drop = useCallback(() => { setYielded(true); setPinned(false); }, []);
  useEffect(() => () => { if (dropShown === drop) dropShown = null; }, [drop]);
  // An open tooltip is Radix's topmost dismissable layer, so it would take the Escape meant for the menu or dialog its
  // trigger is in: Tab to a dialog's Close, "Close (Esc)" opens, and Esc closes only the bubble. Window capture runs
  // before Radix's document listener, and flushSync has the layer gone by then.
  const tellCaller = useRef(onOpenChange);
  useLayoutEffect(() => { tellCaller.current = onOpenChange; });
  useEffect(() => {
    if (!shown || !inLayer || pinned) return;
    const yieldEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') flushSync(() => { setInternalOpen(false); setYielded(true); tellCaller.current?.(false); });
    };
    window.addEventListener('keydown', yieldEscape, true);
    return () => window.removeEventListener('keydown', yieldEscape, true);
  }, [inLayer, pinned, shown]);
  useEffect(() => {
    if (!pinned) return undefined;
    const dismiss = (suppressHover: boolean) => {
      if (suppressHover) pressed.current = true;
      setPinned(false);
      setInternalOpen(false);
      setYielded(true);
      tellCaller.current?.(false);
    };
    const onOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && triggerNow.current?.contains(event.target)) return;
      dismiss(false);
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      flushSync(() => dismiss(true));
    };
    window.addEventListener('pointerdown', onOutside, true);
    window.addEventListener('keydown', onEscape, true);
    return () => {
      window.removeEventListener('pointerdown', onOutside, true);
      window.removeEventListener('keydown', onEscape, true);
    };
  }, [pinned]);

  return (
    <TooltipPrimitive.Root
      delayDuration={TOOLTIP_DELAY_MS}
      // The bubble lets the pointer through, so Radix's grace area for reaching it would only hold back the next tooltip.
      disableHoverableContent
      onOpenChange={(next) => {
        // Recorded as open but never drawn: Radix restarts the group's clock only on the close of one it opened.
        if (next && pressed.current && open === undefined) {
          setYielded(true);
          setInternalOpen(true);
          return;
        }
        const allowed = next && !silent && !pressed.current && !hasExpandedMenu(trigger) && !focusedWithoutKeys(triggerNow.current);
        // Held shut (open={false}), Radix reports the focus that opens but never the blur that closes, so an
        // open recorded then would show the moment the hold lifts, beside whatever tooltip is really wanted.
        setInternalOpen(allowed && open !== false);
        if (allowed) {
          if (dropShown !== drop) dropShown?.();
          dropShown = drop;
          setYielded(false);
        }
        onOpenChange?.(allowed);
      }}
      open={shown}
    >
      <TooltipPrimitive.Trigger
        asChild
        {...(openOnPress ? { 'aria-expanded': pinned } : {})}
        // A menu focuses the row under the pointer, and focus opens a tooltip at once: sweeping down a menu would flash
        // every reason. Preventing Radix's focus handler leaves the hovered row to the ordinary delay.
        // The same for focus the app moved (see `focusCarried`); the browser calls that `:focus-visible` too.
        onFocus={(event) => { if (!focusCarried || (inMenu && event.currentTarget.matches(':hover'))) event.preventDefault(); }}
        // Refused here, before Radix counts it as an open: one it thinks it opened makes every other tooltip instant.
        onPointerMove={(event) => { if (silent || pressed.current || hasExpandedMenu(event.currentTarget)) event.preventDefault(); }}
        onPointerEnter={() => { pressed.current = false; }}
        onPointerDown={() => { if (!openOnPress) { pressed.current = true; setYielded(true); } }}
        onClick={openOnPress ? (event) => {
          if (silent || hasExpandedMenu(triggerNow.current)) return;
          // Stop Radix's own trigger onClick from firing context.onClose on the click that opens this tip.
          event.preventDefault();
          const next = event.detail === 0 ? !shown : !pinned;
          if (next) {
            pressed.current = false;
            if (dropShown !== drop) dropShown?.();
            dropShown = drop;
            setYielded(false);
            setPinned(true);
            onOpenChange?.(true);
          } else {
            pressed.current = true;
            setPinned(false);
            setInternalOpen(false);
            setYielded(true);
            onOpenChange?.(false);
          }
        } : undefined}
        onContextMenu={() => { pressed.current = true; setInternalOpen(false); setPinned(false); }}
        onPointerLeave={() => { pressed.current = false; }}
        onBlur={() => { pressed.current = false; setPinned(false); }}
        ref={attachTrigger}
      >{children}</TooltipPrimitive.Trigger>
      {/* In a menu, on a press, on Escape, or when a neighbour's opens, it leaves without the exit animation, which would keep the layer, and the Escape, for its length. */}
      {yielded || (inMenu && !shown) ? null : <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          data-gimpshop-tooltip="true"
          className="pointer-events-none z-dialog max-w-[360px] text-pretty break-words origin-[var(--radix-tooltip-content-transform-origin)] floating-material rounded-inner border border-hairline bg-panel-raised px-2 py-1 text-[11px] leading-4 text-primary shadow-floating data-[state=delayed-open]:animate-pop-in data-[state=closed]:animate-pop-out"
          // The spoken description keeps the sentence as written, not the words and chip run together.
          aria-label={written ? content as string : undefined}
          ref={placeBubble}
          side={placement?.side ?? side}
          collisionPadding={8}
          sideOffset={placement?.offset ?? TOOLTIP_GAP}
          // Radix gives content an inline pointer-events value inside a modal menu.
          style={{ pointerEvents: 'none' }}
        >
          {keys || detail ? (
            <span className="flex items-center gap-2">
              <span className={detail ? 'min-w-0 font-medium' : 'min-w-0'}>{words}</span>{' '}
              {keys ? <KeyCaps keys={keys} spread={Boolean(detail)} /> : null}
            </span>
          ) : content}
          {detail ? <span className="mt-0.5 block text-secondary">{firstClause(detail)}</span> : null}
          {more ? <span className="mt-0.5 block text-muted">{more}</span> : null}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>}
    </TooltipPrimitive.Root>
  );
}

/** One cap per key, as they sit on the keyboard; `spread` seats them at the far edge of a bubble with a second line. */
function KeyCaps({ keys, spread }: { keys: string; spread: boolean }) {
  return (
    <kbd className={'inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap font-sans text-secondary' + (spread ? ' ml-auto pl-3' : '')} data-tooltip-shortcut="true">
      {keyCaps(keys).map((part, index) => part.cap
        ? <span className="inline-grid h-4 min-w-4 place-items-center rounded-[4px] bg-button-fill px-1 pb-px text-[11px] leading-none shadow-[inset_0_0_0_1px_var(--hairline)]" key={index}>{part.text}</span>
        : <span className="whitespace-pre text-muted" key={index}>{part.text}</span>)}
    </kbd>
  );
}
