import { createContext, useContext, useLayoutEffect, useState, type ComponentProps, type ReactNode } from 'react';

import * as TooltipPrimitive from '@radix-ui/react-tooltip';

interface TooltipProps {
  children: ReactNode;
  content: ReactNode;
  /** Optional keyboard shortcut, shown as a chip after the text (for example "Ctrl+Z"). */
  shortcut?: string;
  side?: 'top' | 'right' | 'bottom' | 'left';
  /** Controlled state, for a caller that must veto an open (see Dialog's close button). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

const ProviderPresent = createContext(false);

/** After one tooltip has shown, its neighbours open with no delay for this long (delay grouping). */
export const TOOLTIP_GROUP_WINDOW_MS = 600;

/**
 * The app mounts one of these at its root (src/App.tsx). A Tooltip rendered with no provider above it (a test, a
 * lazily mounted surface) wraps itself in a local one rather than throwing, so no caller has to carry its own.
 */
export function TooltipProvider(props: ComponentProps<typeof TooltipPrimitive.Provider>) {
  return <ProviderPresent.Provider value><TooltipPrimitive.Provider skipDelayDuration={TOOLTIP_GROUP_WINDOW_MS} {...props} /></ProviderPresent.Provider>;
}

function hasExpandedMenu(trigger: HTMLElement | null): boolean {
  return trigger?.getAttribute('aria-haspopup') === 'menu' && trigger.getAttribute('aria-expanded') === 'true';
}

export function Tooltip(props: TooltipProps) {
  return useContext(ProviderPresent) ? <TooltipRoot {...props} /> : <TooltipProvider><TooltipRoot {...props} /></TooltipProvider>;
}

function TooltipRoot({ children, content, onOpenChange, open, shortcut, side = 'right' }: TooltipProps) {
  const [trigger, setTrigger] = useState<HTMLElement | null>(null);
  const [internalOpen, setInternalOpen] = useState(false);
  const [menuExpanded, setMenuExpanded] = useState(false);

  useLayoutEffect(() => {
    if (!trigger) return;
    const syncMenu = () => {
      const expanded = hasExpandedMenu(trigger);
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

  return (
    <TooltipPrimitive.Root
      delayDuration={250}
      onOpenChange={(next) => {
        const allowed = next && !hasExpandedMenu(trigger);
        // Held shut (open={false}), Radix reports the focus that opens but never the blur that closes, so an
        // open recorded then would show the moment the hold lifts, beside whatever tooltip is really wanted.
        setInternalOpen(allowed && open !== false);
        onOpenChange?.(allowed);
      }}
      open={!menuExpanded && (open ?? internalOpen)}
    >
      <TooltipPrimitive.Trigger asChild ref={setTrigger}>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          data-gimpshop-tooltip="true"
          className="pointer-events-none z-50 origin-[var(--radix-tooltip-content-transform-origin)] floating-material rounded-floating border border-border bg-panel-raised px-2 py-1.5 text-[11px] text-primary shadow-lg shadow-black/30 data-[state=delayed-open]:animate-pop-in data-[state=instant-open]:animate-pop-in data-[state=closed]:animate-pop-out"
          side={side}
          sideOffset={8}
          // Radix gives content an inline pointer-events value inside a modal menu.
          style={{ pointerEvents: 'none' }}
        >
          {shortcut ? (
            <span className="flex items-center gap-2">
              <span>{content}</span>
              <kbd className="rounded border border-border px-1 font-sans text-[10px] leading-4 text-muted" data-tooltip-shortcut="true">{shortcut}</kbd>
            </span>
          ) : content}
          <TooltipPrimitive.Arrow className="fill-panel-raised" />
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}
