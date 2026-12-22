import { createContext, useContext, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { REDUCED_MOTION_QUERY } from '@/ui/hooks/usePrefersReducedMotion';
import { ASK_MENU_ROW_CLASS } from './askCopy';
import { AskStopGlyph } from './askOptionGlyphs';
import { MOTION_EASE, MOTION_MS } from '@/ui/primitives/motion';

const MO = { exit: MOTION_MS.exit } as const;

/**
 * More Options' own close, for an option that starts something outside the disclosure — in the conversation or the
 * decision area. `AskExperience` provides it around the disclosure's content, so a launcher the host composes into
 * `slots.optionActions` closes the disclosure the same way Ask's own options do. Call it only once the thing has
 * started: a refusal reported inside the disclosure must stay in view. Involvement never calls it, because a person
 * adjusts it in a row; the view switcher does on a pick (see `useAskOptionsDismissal`). Outside Ask it does nothing.
 */
export const AskOptionsCloseContext = createContext<() => void>(() => undefined);

export function useCloseAskOptions(): () => void {
  return useContext(AskOptionsCloseContext);
}

/** An option that always starts what it names: it closes More Options, then acts. */
export function AskOptionAction({ onAction, children, tone = 'default', glyph, live = false, title }: Readonly<{ onAction: () => void; children: ReactNode;
  /** `stop` gives the row the stop shape; it is red only while `live` (a run in flight), never for a settled Stop. */ tone?: 'default' | 'stop';
  /** A 14 px drawing from `askOptionGlyphs`; Stop brings its own. */ glyph?: ReactNode; live?: boolean; title?: string }>) {
  const closeOptions = useCloseAskOptions();
  const lead = glyph ?? (tone === 'stop' ? <AskStopGlyph /> : null);
  return <button type="button" data-ask-option-tone={tone === 'stop' ? 'stop' : undefined} title={title}
    className={tone === 'stop' && live ? `${ASK_MENU_ROW_CLASS} !text-ai-error-raised` : ASK_MENU_ROW_CLASS} onClick={() => { closeOptions(); onAction(); }}>
    {lead ? <span data-ask-option-lead="true" className="mr-2 inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center text-secondary">{lead}</span> : null}
    <span className="min-w-0">{children}</span></button>;
}

/** Keys that move the view switcher's selection one step (a segmented control): such a step is not a pick. */
const ASK_OPTIONS_STEP_KEYS = new Set(['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End']);

/**
 * Escape and view picks for the More Options `<details>`. Escape from anywhere inside it (the summary included) closes
 * it, unless a listbox portalled from inside it took the key first. A view picked with the pointer, Enter or Space
 * closes it so the body change is seen; an arrow-key step does not, or walking from Conversation to Activity would
 * close the menu on Context. Focus left inside goes back to the summary through `close`.
 */
export function useAskOptionsDismissal(close: () => void) {
  const stepping = useRef(false);
  return {
    onKeyDownCapture: (event: KeyboardEvent<HTMLElement>) => { stepping.current = ASK_OPTIONS_STEP_KEYS.has(event.key); },
    onPointerDownCapture: () => { stepping.current = false; },
    onKeyDown: (event: KeyboardEvent<HTMLDetailsElement>) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || !event.currentTarget.open) return;
      if (event.target instanceof Element && event.target.closest('[role="listbox"],[data-radix-popper-content-wrapper],[data-radix-select-content]')) return;
      event.preventDefault();
      close();
    },
    afterViewPick: () => {
      const step = stepping.current;
      stepping.current = false;
      if (!step) close();
    },
  };
}

/** The popover's entry from its icon: opacity and a 4 px drop over `exit`, ease-out. Reduced motion: none. */
export function playAskOptionsEntry(options: HTMLDetailsElement): void {
  if (!options.open) return;
  const popover = options.querySelector<HTMLElement>('[data-ask-options-popover="true"]');
  if (!popover || typeof popover.animate !== 'function') return;
  const view = options.ownerDocument.defaultView;
  if (typeof view?.matchMedia === 'function' && view.matchMedia(REDUCED_MOTION_QUERY).matches) return;
  popover.animate([{ opacity: 0, transform: 'translateY(-4px)' }, { opacity: 1, transform: 'none' }],
    { duration: MO.exit, easing: MOTION_EASE.out });
}
