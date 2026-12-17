import { useState } from 'react';
import { History, Layers3, Palette, SlidersHorizontal } from 'lucide-react';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { ESSENTIAL_PANEL_DOCK_PANEL_IDS, essentialPanelDockPanelLabel } from '@/lib/shell/panelDock';
import { useEditorStore } from '@/state/editorStore';
import { Tooltip } from '@/ui/primitives';
import { AskMark } from '@/ui/primitives/AskMark';
import { useEnergyLive } from '@/ui/primitives/energyEdge';

export const ASK_PANEL_RAIL_WIDTH = 48;
const ICONS = { layers: Layers3, properties: SlidersHorizontal, history: History, color: Palette };

/** Ask's own seat at the head of the rail: it brings the cursor back to the Ask box. The spark answers hover and focus, and breathes while Ask works. */
function AskLaunch() {
  const [engaged, setEngaged] = useState(false);
  const working = useEnergyLive();
  return <Tooltip content="Ask" side="left">
    <button type="button" aria-label="Back to Ask" data-ask-panel-rail-ask="true" data-ask-launch-working={working ? 'true' : undefined}
      className="focus-ring ask-focus-ring grid h-11 w-11 shrink-0 place-items-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary motion-reduce:transition-none"
      onPointerEnter={() => setEngaged(true)} onPointerLeave={() => setEngaged(false)}
      onFocus={() => setEngaged(true)} onBlur={() => setEngaged(false)}
      onClick={() => document.querySelector<HTMLTextAreaElement>('textarea[data-ask-composer="true"]')?.focus()}>
      <AskMark size={16} live={{ engaged, working }} />
    </button>
  </Tooltip>;
}

/** A temporary seat: opening a panel uses the dock's normal selection and focus handoff. */
export function AskPanelRail() {
  return <aside id="editor-panel-dock" data-ask-panel-rail="true" tabIndex={-1}
    className="col-span-2 flex min-h-0 flex-col items-center gap-1 border-l border-strong bg-panel py-2">
    <AskLaunch />
    {ESSENTIAL_PANEL_DOCK_PANEL_IDS.map(panel => {
      const Icon = ICONS[panel];
      const label = essentialPanelDockPanelLabel(panel);
      return <Tooltip key={panel} content={label} side="left">
        <button type="button" aria-label={label} data-ask-panel-rail-button={panel}
          className="focus-ring grid h-11 w-11 shrink-0 place-items-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary motion-reduce:transition-none"
          onClick={() => {
            useAgentWorkspaceStore.setState({ askDockExpanded: true });
            const editor = useEditorStore.getState();
            editor.focusPanel(panel);
            editor.requestPanelDockFocus(panel);
          }}>
          <Icon aria-hidden="true" className="h-4 w-4" />
        </button>
      </Tooltip>;
    })}
  </aside>;
}
