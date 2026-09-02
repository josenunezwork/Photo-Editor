import { ChevronRight } from 'lucide-react';
import type { KeyboardEvent, ReactNode, Ref } from 'react';

/**
 * IMP31 item 13 — the agent pre-run header, in one control language.
 *
 * The header used to stack four different idioms with no hierarchy between
 * them: two bordered mini-buttons whose label sat at `text-[11px]` and whose
 * detail line at an off-scale `text-[10px]`, a dot-and-caption status readout
 * wedged into the same column as those buttons, and — further down, in its own
 * block — a `grid` of two `text-[11px]` tabs. Four kinds of thing that looked
 * like four different products.
 *
 * They are not four of a kind, so the fix is not to make them look identical.
 * It is to say what each one *is* and let the shared vocabulary carry the rest:
 *
 *   1. **Mode** (`AgentRunModeTabList` / `AgentRunModeTab`) — the consequential
 *      choice on this surface: which execution workspace you are in. It is the
 *      only full-width control, and the only one whose selected state is a
 *      fill. Heaviest of the four.
 *   2. **Reference** (`AgentRunHeaderDisclosure`) — the two dialog openers. Both
 *      already declare `aria-haspopup="dialog"`; now they say so visually too,
 *      with a shared trailing chevron, a shared frame, and a title/detail pair
 *      in the same two sizes. They read as one family of two, not as two
 *      unrelated buttons that happen to be adjacent.
 *   3. **Indicator** (`AgentRunHeaderStatus`) — not a control at all. It gets no
 *      frame, no hit target, and the smallest type, so it can never be mistaken
 *      for something to press.
 *
 * The shared vocabulary is the IMP30 contract, applied here without exception:
 * the 4 px spacing scale (`gap-2`, `px-3`, `py-2`, `mt-1` — no `gap-1.5`, no
 * `mt-0.5`), three of the four type sizes (`text-[12px]` for control labels,
 * `text-[11px]` for metadata, nothing off-scale), `min-h-11` on everything
 * pressable, and the `.focus-ring` idiom.
 *
 * Colour follows the contract's CORRECTED state rule. `--success` / `--warn`
 * ride on the status dot — an 8 px fill, which needs only the 3:1 non-text
 * floor — while every label on this surface renders in `--text-primary` or
 * `--text-secondary`. The state is also always spelled out in words next to
 * the dot ("Gemini Ready", "Checking…", "Gemini Offline", "On-device"), so a
 * reader who cannot separate the hues loses nothing.
 *
 * Presentation only. Nothing here decides what a control does or where it
 * leads; every string, every handler and every id is passed in by
 * `AgentRunWorkspace`.
 */

/**
 * The header's right-hand rail: the indicator on its own line, the reference
 * controls below it.
 *
 * The controls wrap rather than truncate. Given room they sit side by side;
 * squeezed — the boxed presentation is a ~330 px dock — the row wraps them into
 * a stack, and each one's detail line wraps inside it. The rail is deliberately
 * NOT `shrink-0`: a rail that cannot shrink cannot wrap, and would instead push
 * its own content past the agent column, whose body clips overflow-x.
 * Truncation is a bug, not a style; clipping is worse.
 */
export function AgentRunHeaderRail({
  children,
  status,
}: {
  readonly children: ReactNode;
  readonly status: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col items-end gap-2">
      {status}
      <div className="flex min-w-0 flex-wrap items-stretch justify-end gap-2">
        {children}
      </div>
    </div>
  );
}

/** Which hue the status dot carries. Never applied to the label. */
export type AgentRunHeaderStatusTone = 'attention' | 'checking' | 'ready';

const STATUS_DOT: Readonly<Record<AgentRunHeaderStatusTone, string>> = {
  attention: 'bg-warn',
  checking: 'bg-muted',
  ready: 'bg-success',
};

/**
 * A non-interactive readout. It is deliberately the quietest thing in the
 * header: no border, no fill, no hit target.
 */
export function AgentRunHeaderStatus({
  ariaLabel,
  children,
  tone,
}: {
  readonly ariaLabel: string;
  readonly children: ReactNode;
  readonly tone: AgentRunHeaderStatusTone;
}) {
  return (
    <span
      aria-label={ariaLabel}
      className="inline-flex max-w-full items-center gap-2 text-[11px] leading-4 text-secondary"
      data-agent-run-header-status={tone}
      role="status"
    >
      <span
        aria-hidden="true"
        className={`h-2 w-2 shrink-0 rounded-full ${STATUS_DOT[tone]}`}
      />
      {children}
    </span>
  );
}

/**
 * One reference control: a framed opener carrying a title and a one-line
 * summary of what is behind it. Most instances open a dialog; the keyless
 * planner instance reveals its exact inline starter disclosure instead.
 */
export function AgentRunHeaderDisclosure({
  ariaLabel,
  buttonRef,
  controls,
  detail,
  expanded,
  label,
  onClick,
  popup = 'dialog',
}: {
  readonly ariaLabel: string;
  readonly buttonRef?: Ref<HTMLButtonElement>;
  /** Inline disclosure id when this is not a popup opener. */
  readonly controls?: string;
  readonly detail: ReactNode;
  readonly expanded: boolean;
  readonly label: ReactNode;
  readonly onClick: () => void;
  /** False removes popup semantics for an inline disclosure relationship. */
  readonly popup?: 'dialog' | false;
}) {
  return (
    <button
      aria-controls={controls}
      aria-expanded={expanded}
      aria-haspopup={popup === false ? undefined : popup}
      aria-label={ariaLabel}
      className="focus-ring flex min-h-11 min-w-0 max-w-full items-center gap-2 rounded border border-border bg-panel px-3 py-2 text-left hover:bg-hover"
      onClick={onClick}
      ref={buttonRef}
      type="button"
    >
      <span className="min-w-0">
        <span className="block text-[12px] font-medium leading-4 text-primary">
          {label}
        </span>
        <span className="mt-1 block text-[11px] leading-4 text-secondary">
          {detail}
        </span>
      </span>
      <ChevronRight
        aria-hidden="true"
        className="h-4 w-4 shrink-0 text-muted"
        strokeWidth={2}
      />
    </button>
  );
}

/** The mode control's frame. One per surface. */
export function AgentRunModeTabList({
  ariaLabel,
  children,
}: {
  readonly ariaLabel: string;
  readonly children: ReactNode;
}) {
  return (
    <div
      aria-label={ariaLabel}
      className="mt-2 grid grid-cols-2 gap-1 rounded border border-border bg-panel p-1"
      role="tablist"
    >
      {children}
    </div>
  );
}

/**
 * One segment of the mode control.
 *
 * `tabIndex` is derived from `selected` rather than passed: the roving
 * tabindex of a single-select tablist is by definition the selection, and the
 * two call sites previously restated that derivation by hand.
 */
export function AgentRunModeTab({
  buttonRef,
  children,
  controls,
  describedBy,
  disabled,
  id,
  onClick,
  onKeyDown,
  selected,
}: {
  readonly buttonRef?: Ref<HTMLButtonElement>;
  readonly children: ReactNode;
  readonly controls: string;
  readonly describedBy?: string | undefined;
  readonly disabled: boolean;
  readonly id: string;
  readonly onClick: () => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
  readonly selected: boolean;
}) {
  return (
    <button
      aria-controls={controls}
      aria-describedby={describedBy}
      aria-selected={selected}
      className="focus-ring flex min-h-11 min-w-0 items-center justify-center rounded px-3 text-[12px] leading-4 text-secondary hover:bg-hover hover:text-primary disabled:opacity-45 aria-selected:bg-active aria-selected:font-medium aria-selected:text-primary"
      disabled={disabled}
      id={id}
      onClick={onClick}
      onKeyDown={onKeyDown}
      ref={buttonRef}
      role="tab"
      tabIndex={selected ? 0 : -1}
      type="button"
    >
      {children}
    </button>
  );
}
