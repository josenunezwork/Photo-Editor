import { ChevronDown } from 'lucide-react';

import type { ReactNode, Ref } from 'react';

/**
 * IMP30 lane B — the one disclosure idiom the Agent Run intake uses.
 *
 * Before this, intake stacked four unrelated control idioms in one narrow
 * column: two bare `<details>` blocks with **no expand affordance of any kind**
 * (nothing told a person that "Run source" or "Starters & Recent Goals" could
 * be opened), a checkbox in a box, and a pair of stacked buttons. This module
 * gives the disclosures a single shape — title, a supporting line that wraps
 * instead of truncating, an optional right-hand metadata slot, and a chevron
 * that states expanded/collapsed — so they read as one family.
 *
 * It is presentation only. By default it renders `<details>`/`<summary>`, owns
 * no state, and every caller keeps its own `data-testid`, ids, and children.
 *
 * IMP35: a caller may instead *control* the disclosure by passing `open` (with
 * `onOpenChange`), which is what lets the workspace expand Starters & Recent
 * Goals from elsewhere — a refusal's "Show What It Can Do" redirect, or the
 * true-first-run auto-open. Controlling it grants nothing and stores nothing;
 * it is the same chrome with the boolean lifted out.
 */
export function IntakeDisclosure({
  children,
  className = '',
  defaultOpen = false,
  id,
  meta,
  onOpenChange,
  open,
  summaryLabel,
  summaryRef,
  supporting,
  testId,
  title,
}: {
  readonly children: ReactNode;
  /** Extra classes for the `<details>` element itself. */
  readonly className?: string;
  /** Uncontrolled initial state; ignored when `open` is supplied. */
  readonly defaultOpen?: boolean;
  /** Stable relationship target for controls that reveal this disclosure. */
  readonly id?: string;
  /** Right-aligned metadata (counts, budgets). Never an interactive control. */
  readonly meta?: ReactNode;
  /** Controlled-mode change handler; required in spirit whenever `open` is. */
  readonly onOpenChange?: (next: boolean) => void;
  /** Supplying this makes the disclosure controlled by the caller. */
  readonly open?: boolean;
  /** The accessible name for the summary, preserved verbatim from each caller. */
  readonly summaryLabel: string;
  /** Registers the summary element, e.g. as a focus-handoff target. */
  readonly summaryRef?: Ref<HTMLElement>;
  /**
   * The collapsed-state explanation. It **wraps**; IMP30 treats truncating an
   * explanatory string as a bug, and these lines previously carried `truncate`.
   */
  readonly supporting?: ReactNode;
  readonly testId?: string;
  readonly title: string;
}) {
  const controlled = open !== undefined;
  return (
    <details
      className={`group overflow-hidden rounded border border-border bg-panel ${className}`}
      data-testid={testId}
      id={id}
      // Controlled mode mirrors `StepExplanationCard`: activation is handled
      // synchronously on the summary, and `onToggle` stays wired as an
      // idempotent catch for any user-agent expansion (find-in-page).
      onToggle={
        controlled
          ? (event) => {
              const next = event.currentTarget.open;
              if (next !== open) onOpenChange?.(next);
            }
          : undefined
      }
      open={controlled ? open : defaultOpen}
    >
      <summary
        aria-label={summaryLabel}
        className="focus-ring flex min-h-11 cursor-pointer list-none items-center gap-2 px-2 py-2 text-[12px] text-secondary hover:bg-hover [&::-webkit-details-marker]:hidden"
        onClick={
          controlled
            ? (event) => {
                event.preventDefault();
                onOpenChange?.(!open);
              }
            : undefined
        }
        ref={summaryRef}
      >
        <ChevronDown
          aria-hidden="true"
          className="h-4 w-4 shrink-0 text-muted transition-transform duration-150 ease-pro group-open:rotate-180 motion-reduce:transition-none"
        />
        <span className="min-w-0 flex-1">
          {/*
            OAS M6 (root's review, finding 6) — one visual weight below the
            seat: every intake disclosure title (Run source, Starters & Recent
            Goals, Run Settings & Privacy, the provider and region pickers) is
            12 px secondary, the same weight as Look and the reference strip,
            so the seat is the only thing on the screen that reads as primary.
          */}
          <span className="block text-[12px] font-medium text-secondary">
            {title}
          </span>
          {supporting ? (
            // `text-secondary`, not `text-muted`: this summary takes
            // `hover:bg-hover`, and `muted` on `hover` is 3.91:1 — under the
            // 4.5:1 body text needs. The chevron above may stay `muted`
            // because an icon is judged at 3:1.
            <span className="mt-1 block text-[11px] leading-4 text-secondary">
              {supporting}
            </span>
          ) : null}
        </span>
        {meta ? <span className="shrink-0">{meta}</span> : null}
      </summary>
      <div className="border-t border-border p-2">{children}</div>
    </details>
  );
}
