/*
 * IMP30 Lane A — the region slots of the Agent workspace.
 *
 * The agent column is three stacked regions, top to bottom:
 *
 *   INTAKE    what you are asking for, and how it will be reviewed
 *   STREAM    what the agent is doing, right now
 *   DECISION  what it produced, and what you do about it
 *
 * plus a full-width LEDGER drawer for history and receipts.
 *
 * Lanes B–E own the leaf components rendered *into* these slots; this file
 * owns nothing but the slot. That division is the whole reason the regions are
 * a component instead of a `<div>` at each call site: region padding, heading
 * type step, and the gap between stacked cards are decided once here, so six
 * lanes cannot each invent their own.
 *
 * Every region renders unconditionally, even when its contents are all
 * currently `null`. A region that disappeared whenever its conditional
 * children happened to be empty would make the column change shape under the
 * person mid-run; instead it collapses to its heading and summary, which say
 * what will appear there.
 */
import { useEffect, useRef, type ReactNode, type Ref } from 'react';
import { createPortal } from 'react-dom';

import {
  agentWorkspaceRegionLabel,
  useAgentWorkspaceStore,
  type AgentWorkspaceRegionId,
} from '@/lib/shell/agentWorkspaceLayout';

/**
 * Region padding is 16 and stacked cards gap 12 (foundation contract,
 * "Spacing"). Both live here so no leaf component has to know them.
 */
// `empty:hidden` is load-bearing, not a flourish: every region renders
// unconditionally so the column's structure never changes shape mid-run, and
// a region whose contents are all currently `null` would otherwise leave 32 px
// of dead padding under its heading.
const REGION_BODY_CLASS = 'flex min-w-0 flex-col gap-3 p-4 empty:hidden';

export interface AgentRunRegionProps {
  /** Which of the three stacked regions this is. */
  readonly region: AgentWorkspaceRegionId;
  /**
   * The one 15px heading the region is allowed. Defaults to the shared label
   * so a caller cannot accidentally ship two different names for one region.
   */
  readonly heading?: string;
  /** Optional programmatic wayfinding target; never enters the tab order. */
  readonly headingRef?: Ref<HTMLHeadingElement>;
  /**
   * OAS M6 — render the heading for assistive technology only. The region is
   * still named (`aria-labelledby` resolves to the same id); a caller whose
   * host already titles the surface one line above uses this so the summary
   * is the first visible line.
   */
  readonly headingHidden?: boolean;
  /**
   * One short line under the heading. It wraps; it never truncates
   * (truncation is a bug, not a style).
   */
  readonly summary?: string;
  /**
   * Rendered right of the heading, on the heading's own row. Reserved for a
   * single control — a disclosure or a count, never a row of buttons.
   */
  readonly headerSlot?: ReactNode;
  readonly children?: ReactNode;
}

export function AgentRunRegion({
  children,
  headerSlot,
  heading,
  headingHidden = false,
  headingRef,
  region,
  summary,
}: AgentRunRegionProps) {
  const label = heading ?? agentWorkspaceRegionLabel(region);
  const headingId = `agent-run-region-${region}-heading`;

  return (
    <section
      aria-labelledby={headingId}
      className="min-w-0 border-b border-border last:border-b-0"
      data-agent-run-region={region}
    >
      <div className="flex min-w-0 items-start justify-between gap-3 px-4 pt-4">
        <div className="min-w-0">
          <h2
            className={
              headingHidden
                ? 'sr-only'
                : headingRef
                  ? 'focus-ring rounded text-[15px] font-medium leading-5 text-primary'
                  : 'text-[15px] font-medium leading-5 text-primary'
            }
            id={headingId}
            ref={headingRef}
            tabIndex={headingRef ? -1 : undefined}
          >
            {label}
          </h2>
          {summary ? (
            <p className={headingHidden ? 'text-[12px] leading-4 text-muted' : 'mt-1 text-[12px] leading-4 text-muted'}>{summary}</p>
          ) : null}
        </div>
        {headerSlot ? <div className="shrink-0">{headerSlot}</div> : null}
      </div>
      <div className={REGION_BODY_CLASS}>{children}</div>
    </section>
  );
}

/**
 * The LEDGER drawer's contents.
 *
 * The drawer itself is app chrome (it spans the canvas as well as the column),
 * so it is rendered by the shell and its body is portaled in from here. When
 * no shell is mounted — every unit test renders `AgentRunWorkspace` on its own
 * — the same children render inline instead. Same DOM, same order, same
 * assertions; only the mount point moves.
 *
 * The shell's drawer carries `data-automation-workspace-host`, and it has to:
 * a portal moves the DOM node out of its ancestor chain even though the React
 * tree is unchanged, and `isAutomationWorkspaceTarget` walks the DOM with
 * `closest()`. Without it the receipt and history controls would silently lose
 * the keymap boundary they were written under.
 */
export function AgentRunLedgerRegion({ children }: { readonly children: ReactNode }) {
  const ledgerHost = useAgentWorkspaceStore((state) => state.ledgerHost);

  if (!ledgerHost) {
    return (
      <div className="min-w-0" data-agent-run-ledger="inline">
        {children}
      </div>
    );
  }

  return createPortal(
    <div className="min-w-0" data-agent-run-ledger="drawer">
      {children}
    </div>,
    ledgerHost,
  );
}

/**
 * Registers a DOM node as the ledger drawer's portal host for as long as it is
 * mounted. Kept beside the region so the two halves of the portal can never
 * drift apart.
 */
export function useAgentRunLedgerHost(): (node: HTMLElement | null) => void {
  const setLedgerHost = useAgentWorkspaceStore((state) => state.setLedgerHost);
  const nodeRef = useRef<HTMLElement | null>(null);

  useEffect(
    () => () => {
      if (nodeRef.current) {
        setLedgerHost(null);
      }
    },
    [setLedgerHost],
  );

  return (node: HTMLElement | null) => {
    nodeRef.current = node;
    setLedgerHost(node);
  };
}
