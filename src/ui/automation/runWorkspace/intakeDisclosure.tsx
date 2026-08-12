import { ChevronDown } from "lucide-react";

import type { ReactNode } from "react";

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
 * It is presentation only. It renders `<details>`/`<summary>`, owns no state,
 * and every caller keeps its own `data-testid`, ids, and children.
 */
export function IntakeDisclosure({
  children,
  className = "",
  defaultOpen = false,
  meta,
  summaryLabel,
  supporting,
  testId,
  title,
}: {
  readonly children: ReactNode;
  /** Extra classes for the `<details>` element itself. */
  readonly className?: string;
  readonly defaultOpen?: boolean;
  /** Right-aligned metadata (counts, budgets). Never an interactive control. */
  readonly meta?: ReactNode;
  /** The accessible name for the summary, preserved verbatim from each caller. */
  readonly summaryLabel: string;
  /**
   * The collapsed-state explanation. It **wraps**; IMP30 treats truncating an
   * explanatory string as a bug, and these lines previously carried `truncate`.
   */
  readonly supporting?: ReactNode;
  readonly testId?: string;
  readonly title: string;
}) {
  return (
    <details
      className={`group overflow-hidden rounded border border-border bg-panel ${className}`}
      data-testid={testId}
      open={defaultOpen}
    >
      <summary
        aria-label={summaryLabel}
        className="focus-ring flex min-h-11 cursor-pointer list-none items-center gap-2 px-2 py-2 text-[12px] text-secondary hover:bg-hover [&::-webkit-details-marker]:hidden"
      >
        <ChevronDown
          aria-hidden="true"
          className="h-4 w-4 shrink-0 text-muted transition-transform duration-150 ease-pro group-open:rotate-180 motion-reduce:transition-none"
        />
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-medium text-primary">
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
