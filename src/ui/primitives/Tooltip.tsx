import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';

import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { flushSync } from 'react-dom';

import { shortcutGlyphLabel } from '@/lib/shell/shortcutLabels';

import { splitTooltipShortcut } from './tooltipShortcut';

interface TooltipProps {
  children: ReactNode;
  /** With nothing to say (null, undefined, '') no tooltip opens, so a caller can pass only its refusal. */
  content: ReactNode;
  /** Optional keyboard shortcut, shown as a chip after the text (for example "Ctrl+Z"). Text ending in "(Esc)" or "(Cmd+Z)" gets the same chip. */
  shortcut?: string;
  /** The text may end in a one-letter key, "Keep (K)". Never set it on text ending in a name a person typed. */
  letterKeys?: boolean;
  side?: 'top' | 'right' | 'bottom' | 'left';
  /** Controlled state, for a caller that must veto an open (see Dialog's close button). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

const ProviderPresent = createContext(false);

/** Long enough that a pointer crossing a toolbar opens nothing; one that rests gets its answer. */
export const TOOLTIP_DELAY_MS = 350;

/** After one tooltip has shown, its neighbours open with no delay for this long (delay grouping). */
export const TOOLTIP_GROUP_WINDOW_MS = 600;

/**
 * The app mounts one of these at its root (src/App.tsx). A Tooltip rendered with no provider above it (a test, a
 * lazily mounted surface) wraps itself in a local one rather than throwing, so no caller has to carry its own.
 */
export function TooltipProvider(props: ComponentProps<typeof TooltipPrimitive.Provider>) {
  // An Escape belongs to the app it was pressed in, not to the next one mounted.
  useEffect(() => () => { escapedAt = -Infinity; }, []);
  return <ProviderPresent.Provider value><TooltipPrimitive.Provider skipDelayDuration={TOOLTIP_GROUP_WINDOW_MS} {...props} /></ProviderPresent.Provider>;
}

/** A menu button, or a select, whose list is open: the bubble would lie over the list. */
function hasExpandedMenu(trigger: HTMLElement | null): boolean {
  return trigger?.getAttribute('aria-expanded') === 'true'
    && (trigger.getAttribute('aria-haspopup') === 'menu' || trigger.getAttribute('role') === 'combobox');
}

/** Long enough for a panel Escape closed to leave and hand focus back. */
const HANDED_BACK_MS = 1000;
/** When Escape was last pressed on a focused control, on the event clock; any other key or pointer press since clears it. */
let escapedAt = -Infinity;
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', event => {
    escapedAt = event.key === 'Escape' && document.activeElement !== document.body ? event.timeStamp : -Infinity;
  }, true);
  window.addEventListener('pointerdown', () => { escapedAt = -Infinity; }, true);
}

/**
 * Focus the app moved after a click (a closed panel hands it back to its button) says nothing: that bubble would sit
 * over the controls beside it until the next blur. Keyboard focus and a pointer at rest still open it.
 */
function focusedWithoutKeys(trigger: HTMLElement | null): boolean {
  if (!trigger || document.activeElement !== trigger) return false;
  try { return !trigger.matches(':focus-visible') && !trigger.matches(':hover'); } catch { return false; }
}

export function Tooltip(props: TooltipProps) {
  return useContext(ProviderPresent) ? <TooltipRoot {...props} /> : <TooltipProvider><TooltipRoot {...props} /></TooltipProvider>;
}

function TooltipRoot({ children, content, letterKeys = false, onOpenChange, open, shortcut, side = 'right' }: TooltipProps) {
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
  // A right-click soon after the pointer arrives leaves Radix's hover delay running, and the bubble would then open
  // over the context menu. It stays shut until the pointer leaves.
  const contextMenuOpened = useRef(false);
  const [menuExpanded, setMenuExpanded] = useState(false);
  // The same for an open from just before the hold: Radix never reports the blur or leave that ended it meanwhile.
  useLayoutEffect(() => { if (open === false) setInternalOpen(false); }, [open]);

  useLayoutEffect(() => {
    if (!trigger) return;
    let wasExpanded = false;
    const syncMenu = () => {
      const expanded = hasExpandedMenu(trigger);
      // A menu used from the keyboard hands focus back just as an Escape does, and the bubble would then stay until the next click.
      if (wasExpanded && !expanded) escapedAt = performance.now();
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

  const shown = !silent && !menuExpanded && (open ?? internalOpen);
  const inMenu = trigger?.closest('[role="menu"]') != null;
  const inLayer = inMenu || trigger?.closest('[role="dialog"], [role="alertdialog"]') != null;
  const [yielded, setYielded] = useState(false);
  // An open tooltip is Radix's topmost dismissable layer, so it would take the Escape meant for the menu or dialog its
  // trigger is in: Tab to a dialog's Close, "Close (Esc)" opens, and Esc closes only the bubble. Window capture runs
  // before Radix's document listener, and flushSync has the layer gone by then.
  const tellCaller = useRef(onOpenChange);
  useLayoutEffect(() => { tellCaller.current = onOpenChange; });
  useEffect(() => {
    if (!shown || !inLayer) return;
    const yieldEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') flushSync(() => { setInternalOpen(false); setYielded(true); tellCaller.current?.(false); });
    };
    window.addEventListener('keydown', yieldEscape, true);
    return () => window.removeEventListener('keydown', yieldEscape, true);
  }, [inLayer, shown]);

  return (
    <TooltipPrimitive.Root
      delayDuration={TOOLTIP_DELAY_MS}
      // The bubble lets the pointer through, so Radix's grace area for reaching it would only hold back the next tooltip.
      disableHoverableContent
      onOpenChange={(next) => {
        const allowed = next && !silent && !contextMenuOpened.current && !hasExpandedMenu(trigger) && !focusedWithoutKeys(triggerNow.current);
        // Held shut (open={false}), Radix reports the focus that opens but never the blur that closes, so an
        // open recorded then would show the moment the hold lifts, beside whatever tooltip is really wanted.
        setInternalOpen(allowed && open !== false);
        if (allowed) setYielded(false);
        onOpenChange?.(allowed);
      }}
      open={shown}
    >
      <TooltipPrimitive.Trigger
        asChild
        // A menu focuses the row under the pointer, and focus opens a tooltip at once: sweeping down a menu would flash
        // every reason. Preventing Radix's focus handler leaves the hovered row to the ordinary delay.
        // The same for the focus a panel closed with Escape hands back: the browser calls that `:focus-visible` too, and
        // the bubble would cover the controls beside the button.
        onFocus={(event) => { if (event.timeStamp - escapedAt < HANDED_BACK_MS || (inMenu && event.currentTarget.matches(':hover'))) event.preventDefault(); }}
        onContextMenu={() => { contextMenuOpened.current = true; setInternalOpen(false); }}
        onPointerLeave={() => { contextMenuOpened.current = false; }}
        onBlur={() => { contextMenuOpened.current = false; }}
        ref={attachTrigger}
      >{children}</TooltipPrimitive.Trigger>
      {/* In a menu, or on Escape, it leaves without the exit animation, which would keep the layer, and the Escape, for its length. */}
      {yielded || (inMenu && !shown) ? null : <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          data-gimpshop-tooltip="true"
          className="pointer-events-none z-dialog max-w-[280px] text-pretty break-words origin-[var(--radix-tooltip-content-transform-origin)] floating-material rounded-inner border border-hairline bg-panel-raised px-2 py-1 text-[11px] leading-4 text-primary shadow-floating data-[state=delayed-open]:animate-pop-in data-[state=closed]:animate-pop-out"
          // The spoken description keeps the sentence as written, not the words and chip run together.
          aria-label={written ? content as string : undefined}
          side={side}
          collisionPadding={8}
          sideOffset={6}
          // Radix gives content an inline pointer-events value inside a modal menu.
          style={{ pointerEvents: 'none' }}
        >
          {keys ? (
            <span className="flex items-center gap-2">
              <span className="min-w-0">{words}</span>{' '}
              <kbd className="shrink-0 whitespace-nowrap rounded-sm border border-hairline px-1 font-sans text-[11px] leading-4 text-muted" data-tooltip-shortcut="true">{keys}</kbd>
            </span>
          ) : content}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>}
    </TooltipPrimitive.Root>
  );
}
