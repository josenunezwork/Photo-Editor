import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';

import { Keyboard } from 'lucide-react';

import {
  agentRunShortcutGroupsV1,
  type AgentRunKeyPhaseV1,
  type AgentRunKeyPlatformV1,
  type AgentRunShortcutGroupV1,
} from '@/lib/automation/agent/run/agentRunKeymap';
import { Dialog } from '@/ui/primitives/index';
import { AGENT_SHORTCUT_UNAVAILABLE_NO_QUEUE_COPY } from '@/ui/automation/agentRun/workspace/copy';

/**
 * The Agent Run keyboard cheat sheet, plus the visible affordance that opens
 * it.
 *
 * Every row is derived from `AGENT_RUN_KEY_BINDINGS_V1`, so a shortcut that
 * exists but is undocumented is impossible by construction — there is no local
 * row list to drift from the resolver's table.
 *
 * The rows are grouped by phase of a run, in run order, so reading the sheet
 * top to bottom is reading the keyboard path through a run: prepare a preview,
 * watch it work, decide about what it produced, leave a sheet, and the one
 * gesture that works anywhere. When the host hands over live groups, each row
 * also states whether it is usable right now — in text, never by dimming
 * alone, since "greyed out" is not a state a person can hear or reliably see.
 *
 * Presentation only: the sheet lists gestures, it never performs one.
 */

/**
 * The heading for one phase. Purely a rendering concern, so it lives with the
 * renderer rather than in the pure keymap; the switch is exhaustive, so a new
 * phase cannot ship unlabelled.
 */
function phaseHeading(phase: AgentRunKeyPhaseV1): string {
  switch (phase) {
    case 'prepare':
      return 'Before the run';
    case 'in-flight':
      return 'While the run is working';
    case 'decision':
      return 'When a proposal is waiting for you';
    case 'sheet':
      return 'In an open sheet';
    case 'anywhere':
      return 'Any time';
  }
}

export function AgentRunShortcutsDialog({
  groups,
  onOpenChange,
  open,
  platform,
}: {
  /**
   * The live, availability-marked groups from `useAgentRunKeyboard`. Omitting
   * them documents every binding without claiming anything about right now —
   * the sheet never guesses at availability it was not told.
   */
  readonly groups?: readonly AgentRunShortcutGroupV1[];
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly platform: AgentRunKeyPlatformV1;
}) {
  const rendered = useMemo(
    () => groups ?? agentRunShortcutGroupsV1(platform),
    [groups, platform],
  );
  const restoreRef = useRef<HTMLElement | null>(null);
  // Starts `false` even when the sheet mounts open: a host that mounts the
  // sheet on demand (the workspace renders it only while it is open) would
  // otherwise never record an opener at all.
  const openRef = useRef(false);

  /*
   * Return focus to whatever opened the sheet — the keyboard button, or the
   * control the operator was on when the shortcut fired.
   *
   * Radix's modal content calls `preventDefault()` on its close-auto-focus and
   * refocuses its own `Dialog.Trigger`; this sheet is opened by a shortcut as
   * well as by a button, so it has no Radix trigger and focus would otherwise
   * land on `<body>`. A layout effect captures the opener before Radix's
   * passive auto-focus effect moves focus, and the restore is deferred one
   * frame so it wins the close-time focus race.
   */
  const restoreFocus = useCallback(() => {
    const target = restoreRef.current;
    restoreRef.current = null;
    if (!target) return;
    window.requestAnimationFrame(() => {
      if (target.isConnected) target.focus({ preventScroll: true });
    });
  }, []);

  useLayoutEffect(() => {
    const wasOpen = openRef.current;
    openRef.current = open;
    if (open === wasOpen) return;
    if (open) {
      const active = document.activeElement;
      restoreRef.current = active instanceof HTMLElement ? active : null;
      return;
    }
    restoreFocus();
  }, [open, restoreFocus]);

  /*
   * The workspace unmounts the whole sheet rather than toggling `open` back to
   * false, so closing it never runs the transition above. Without this the
   * operator's focus is dropped on the floor — on `<body>`, at the top of the
   * document — every single time they close the sheet in the real app.
   */
  useEffect(
    () => () => {
      if (openRef.current) restoreFocus();
    },
    [restoreFocus],
  );

  return (
    <>
      <button
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Agent Run keyboard shortcuts"
        className="focus-ring mt-2 inline-flex min-h-11 items-center gap-2 rounded border border-border bg-panel px-3 text-[12px] leading-5 text-secondary hover:bg-hover hover:text-primary"
        onClick={() => onOpenChange(true)}
        type="button"
      >
        <Keyboard aria-hidden="true" className="h-4 w-4" />
        Keyboard Shortcuts
      </button>
      <Dialog
        description="These shortcuts are live only while the Agent Run panel has focus, and never while you are typing in a field. Each one stands for a control on this panel; none of them approves, consents, or starts anything on its own."
        onOpenChange={onOpenChange}
        open={open}
        title="Agent Run Keyboard Shortcuts"
      >
        {rendered.map((group) => (
          <section
            className="mt-3 first:mt-2"
            data-agent-run-shortcut-phase={group.phase}
            key={group.phase}
          >
            <h3 className="text-[13px] font-medium leading-5 text-primary">
              {phaseHeading(group.phase)}
            </h3>
            <dl className="mt-2 divide-y divide-border rounded border border-border">
              {group.rows.map((row) => (
                <div
                  className="flex items-start justify-between gap-3 px-2 py-2"
                  data-agent-run-shortcut={row.action}
                  // IMP35: an action can be bound twice (prepare-preview is on
                  // Alt+P and the layered Cmd/Ctrl+Enter), so the key carries
                  // the chord as well as the action.
                  key={`${row.action}:${row.keyLabel}`}
                >
                  <dt className="min-w-0 text-[12px] leading-5 text-secondary">
                    {row.description}
                    {row.available === false ? (
                      <span className="ml-2 whitespace-nowrap text-[11px] leading-4 text-muted">
                        Not available right now
                      </span>
                    ) : null}
                    {row.available === true ? (
                      <span className="sr-only"> — available right now</span>
                    ) : null}
                  </dt>
                  <dd className="shrink-0">
                    {/*
                     * The printed glyphs (⌘, ⌥, ↩) are what is on the
                     * operator's keyboard but are announced as punctuation
                     * names or as nothing at all, so the spoken chord carries
                     * the same instruction to assistive tech.
                     */}
                    <kbd
                      aria-hidden="true"
                      className="rounded border border-border bg-input px-1.5 py-1 font-mono text-[12px] leading-4 text-primary"
                    >
                      {row.keyLabel}
                    </kbd>
                    <span className="sr-only">{row.spokenKeyLabel}</span>
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
        <p className="mt-3 text-[11px] leading-4 text-muted">
          {AGENT_SHORTCUT_UNAVAILABLE_NO_QUEUE_COPY}
        </p>
      </Dialog>
    </>
  );
}
