import { Bot } from 'lucide-react';

import { Tooltip } from '@/ui/primitives';

export function LocalAgentRunShortcut({ onOpen }: { onOpen: () => void }) {
  return (
    <Tooltip
      content={(
        <span className="block max-w-[230px]">
          <span className="block font-medium">Open Agent Run</span>
          <span className="mt-1 block leading-4 text-secondary">Review and run a bounded local automation plan</span>
        </span>
      )}
      side="bottom"
    >
      {/* The visible control remains compact in the 40px top bar. Its
          generated hit surface is 44px square and ends inside the explicit
          8px margins, so it cannot steal pointer input from adjacent chrome. */}
      <button
        aria-label="Open Agent Run"
        className="focus-ring relative mx-2 flex h-7 w-7 shrink-0 touch-manipulation items-center justify-center gap-1.5 rounded border border-accent-muted bg-accent-muted/20 px-1.5 text-accent-hover transition-colors duration-150 ease-pro hover:bg-accent-muted/35 hover:text-primary before:absolute before:-inset-2 before:content-[''] min-[360px]:max-[479px]:w-auto min-[1180px]:w-auto"
        data-agent-run-topbar-shortcut
        onClick={onOpen}
        type="button"
      >
        <Bot aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
        <span className="hidden whitespace-nowrap text-[11px] font-medium min-[360px]:max-[479px]:inline min-[1180px]:inline">Agent Run</span>
      </button>
    </Tooltip>
  );
}
