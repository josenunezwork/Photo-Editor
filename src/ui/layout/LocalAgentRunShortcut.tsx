import { useState } from 'react';
import { Tooltip } from '@/ui/primitives';
import { AskMark } from '@/ui/primitives/AskMark';
import { BUTTON_ASK_ENTRY } from '@/ui/primitives/buttonStyles';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { ASK_ENTRY_COPY, askEntryStateLine } from '@/lib/shell/askEntryCopy';
import { ariaKeyShortcut } from '@/lib/shell/shortcutAria';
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
  return (
    <Tooltip
      content={(
        <span className="block max-w-[230px]">
          <span className="block font-medium">{ASK_ENTRY_COPY.open}</span>
          <span className="mt-1 block leading-4 text-secondary">{disabled ? ASK_ENTRY_COPY.legacyBusy : stateLine ?? ASK_ENTRY_COPY.description}</span>
        </span>
      )}
      shortcut={shortcutGlyphLabel(SHORTCUTS.ask)}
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
        className={BUTTON_ASK_ENTRY + " relative mx-2 w-7 touch-manipulation before:absolute before:-inset-2 before:content-[''] max-[359px]:px-0 min-[360px]:max-[479px]:w-auto min-[480px]:max-[1179px]:px-0 min-[1180px]:w-auto"}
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
