import { useLayoutEffect, useMemo, useRef } from "react";

import { Keyboard } from "lucide-react";

import {
  agentRunShortcutRowsV1,
  type AgentRunKeyPlatformV1,
} from "@/lib/automation/agent/agentRunKeymap";
import { Dialog } from "@/ui/primitives";

/**
 * The Agent Run keyboard cheat sheet, plus the visible affordance that opens
 * it.
 *
 * Every row is derived from `AGENT_RUN_KEY_BINDINGS_V1`, so a shortcut that
 * exists but is undocumented is impossible by construction — there is no local
 * row list to drift from the resolver's table.
 *
 * Presentation only: the sheet lists gestures, it never performs one.
 */
export function AgentRunShortcutsDialog({
  onOpenChange,
  open,
  platform,
}: {
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly platform: AgentRunKeyPlatformV1;
}) {
  const rows = useMemo(() => agentRunShortcutRowsV1(platform), [platform]);
  const restoreRef = useRef<HTMLElement | null>(null);
  const openRef = useRef(open);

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
  useLayoutEffect(() => {
    const wasOpen = openRef.current;
    openRef.current = open;
    if (open === wasOpen) return;
    if (open) {
      const active = document.activeElement;
      restoreRef.current = active instanceof HTMLElement ? active : null;
      return;
    }
    const target = restoreRef.current;
    restoreRef.current = null;
    if (!target) return;
    window.requestAnimationFrame(() => {
      if (target.isConnected) target.focus({ preventScroll: true });
    });
  }, [open]);

  return (
    <>
      <button
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Agent Run keyboard shortcuts"
        className="focus-ring mt-2 inline-flex min-h-11 items-center gap-1.5 rounded border border-border bg-panel px-2 text-[11px] leading-4 text-secondary hover:bg-hover hover:text-primary"
        onClick={() => onOpenChange(true)}
        type="button"
      >
        <Keyboard aria-hidden="true" className="h-3.5 w-3.5" />
        Keyboard Shortcuts
      </button>
      <Dialog
        description="These shortcuts are live only while the Agent Run panel has focus, and never while you are typing in a field. Each one stands for a control on this panel; none of them approves, consents, or starts anything on its own."
        onOpenChange={onOpenChange}
        open={open}
        title="Agent Run Keyboard Shortcuts"
      >
        <dl className="mt-1 divide-y divide-border rounded border border-border">
          {rows.map((row) => (
            <div
              className="flex items-start justify-between gap-3 px-2 py-1.5"
              data-agent-run-shortcut={row.action}
              key={row.action}
            >
              <dt className="min-w-0 text-[12px] leading-5 text-secondary">
                {row.description}
              </dt>
              <dd className="shrink-0">
                <kbd className="rounded border border-border bg-input px-1.5 py-0.5 font-mono text-[11px] leading-4 text-primary">
                  {row.keyLabel}
                </kbd>
              </dd>
            </div>
          ))}
        </dl>
        <p className="mt-2 text-[11px] leading-4 text-muted">
          A shortcut whose control is unavailable right now does nothing at all;
          it never queues an action for later.
        </p>
      </Dialog>
    </>
  );
}
