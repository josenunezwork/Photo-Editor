import { useState } from 'react';
import { Tooltip } from '@/ui/primitives';
import { AskMark } from '@/ui/primitives/AskMark';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { ASK_ENTRY_COPY, askEntryStateLine } from '@/lib/shell/askEntryCopy';
import { ariaKeyShortcut } from '@/lib/shell/shortcutHelp';
import { SHORTCUTS, shortcutGlyphLabel } from '@/lib/shell/shortcutLabels';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useCanvasDraftPresent } from '@/lib/shell/canvasDraftPresence';
import { askButtonEnergy } from '@/lib/shell/askEnergyChrome';
import { useEnergyLive } from '@/ui/primitives/energyEdge';

export function LocalAgentRunShortcut({ onOpen, disabled = false }: { onOpen: () => void; disabled?: boolean }) {
  const askShowing = useAgentWorkspaceStore(state => state.open && !state.editorPanelsVisible);
  const energy = askButtonEnergy({ working: useEnergyLive(), draft: useCanvasDraftPresent(), askShowing });
  const [engaged, setEngaged] = useState(false);
  // The spark and the words say the same thing as the light: working, or a draft waiting behind this button.
  const stateLine = disabled ? null : askEntryStateLine({ working: energy === 'working', waiting: energy === 'waiting' });
  const tooltipHeading = `${ASK_ENTRY_COPY.open} (${shortcutGlyphLabel(SHORTCUTS.ask)})`;
  return (
    <Tooltip
      content={(
        <span className="block max-w-[230px]">
          <span className="block font-medium">{tooltipHeading}</span>
          <span className="mt-1 block leading-4 text-secondary">{disabled ? ASK_ENTRY_COPY.legacyBusy : stateLine ?? ASK_ENTRY_COPY.description}</span>
        </span>
      )}
      side="bottom"
    >
      {/* The visible control remains compact in the 40px top bar. Its
          generated hit surface is 44px square and ends inside the explicit
          8px margins, so it cannot steal pointer input from adjacent chrome. */}
      <button
        aria-description={stateLine ?? undefined}
        aria-keyshortcuts={ariaKeyShortcut(SHORTCUTS.ask)}
        aria-label={disabled ? ASK_ENTRY_COPY.open + '. ' + ASK_ENTRY_COPY.legacyBusy : ASK_ENTRY_COPY.open}
        {...busyRefusal(disabled, onOpen)}
        className="focus-ring ask-focus-ring relative mx-2 flex h-7 w-7 shrink-0 touch-manipulation items-center justify-center gap-1.5 rounded-full border border-transparent bg-hover px-1.5 text-primary transition-[border-color,box-shadow] duration-150 ease-pro hover:border-ask hover:text-primary before:absolute before:-inset-2 before:content-[''] min-[360px]:max-[479px]:w-auto min-[1180px]:w-auto"
        data-agent-run-topbar-shortcut
        data-ask-button-energy={energy}
        onPointerEnter={() => setEngaged(true)}
        onPointerLeave={() => setEngaged(false)}
        onFocus={() => setEngaged(true)}
        onBlur={() => setEngaged(false)}
        type="button"
      >
        {/* Grey at rest with the Ask hue on the mark only; lit by `data-ask-button-energy` (the rule is `askButtonEnergy`). */}
        <AskMark size={14} live={{ engaged: engaged && !disabled, working: energy === 'working', waiting: energy === 'waiting' }} />
        <span className="hidden whitespace-nowrap text-[12px] font-medium min-[360px]:max-[479px]:inline min-[1180px]:inline">{ASK_ENTRY_COPY.label}</span>
      </button>
    </Tooltip>
  );
}
