import { useEffect, useState, useSyncExternalStore } from 'react';
import { History, Layers, Palette } from 'lucide-react';
import { SlidersHorizontal } from '@/ui/icons/startupIcons';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { ASK_ENTRY_COPY, askEntryStateLine } from '@/lib/shell/askEntryCopy';
import { useCanvasDraftPresent } from '@/lib/shell/canvasDraftPresence';
import { documentRedoEndedSnapshot, subscribeCanvasDraftUndo, visibleDocumentRedoStack } from '@/lib/shell/canvasDraftUndo';
import { ESSENTIAL_PANEL_DOCK_PANEL_IDS, essentialPanelDockPanelLabel } from '@/lib/shell/panelDock';
import { useEditorStore } from '@/state/editorStore';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { AskMark } from '@/ui/primitives/AskMark';
import { DoorMark } from '@/ui/primitives/DoorMark';
import { useEnergyLive } from '@/ui/primitives/energyEdge';

export const ASK_PANEL_RAIL_WIDTH = 48;
const ICONS = { layers: Layers, properties: SlidersHorizontal, history: History, color: Palette };

/**
 * Ask's own seat at the head of the rail: it brings the cursor back to the Ask box. The spark answers hover and
 * focus and breathes while Ask works. The rail stands beside the open panel, whose own mark holds the small door
 * while a draft waits, so here only the words say it.
 */
function AskLaunch() {
  const [engaged, setEngaged] = useState(false);
  const working = useEnergyLive();
  const waiting = useCanvasDraftPresent();
  const stateLine = askEntryStateLine({ working, waiting });
  return <Tooltip side="left" content={<span className="block">
    <span className="block">{ASK_ENTRY_COPY.backToAsk}</span>
    {stateLine ? <span className="block text-secondary">{stateLine}</span> : null}
  </span>}>
    <button type="button" aria-label={ASK_ENTRY_COPY.backToAsk} aria-description={stateLine ?? undefined}
      data-ask-panel-rail-ask="true" data-ask-launch-working={working ? 'true' : undefined}
      className="btn btn-ghost focus-ring ask-focus-ring mo-press grid h-11 w-11 shrink-0 place-items-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary"
      onPointerEnter={() => setEngaged(true)} onPointerLeave={() => setEngaged(false)}
      onFocus={() => setEngaged(true)} onBlur={() => setEngaged(false)}
      onClick={() => {
        const direction = document.querySelector<HTMLInputElement>('#general-image-direction:not(:disabled)');
        // The same live test as Ask's `/`: a mounted but undrawn field (a collapsed panel) never takes the focus.
        if (direction && !direction.closest('[inert], [hidden]') && direction.getClientRects().length > 0) { direction.focus(); return; }
        document.querySelector<HTMLTextAreaElement>('textarea[data-ask-composer="true"]')?.focus();
      }}>
      <AskMark size={16} live={{ engaged, working }} />
    </button>
  </Tooltip>;
}

const HISTORY_BUTTON = '[data-ask-panel-rail-button="history"]';

/**
 * True from the moment the Keep light (`playEnergyDrain`) lands on the History button until `clear` runs or the
 * rail unmounts, which is what opening the panels does. The rail only watches for the landing element that
 * function appends to `<body>`; it never starts the light, so a Keep made anywhere else leaves no door.
 */
function useKeptLanded(): readonly [boolean, () => void] {
  const [landed, setLanded] = useState(false);
  useEffect(() => {
    if (typeof MutationObserver === 'undefined') return undefined;
    const pending = new Set<Node>();
    const land = () => setLanded(true);
    const observer = new MutationObserver(records => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (!(node instanceof HTMLElement) || !node.classList.contains('energy-landing')) continue;
          const seat = document.querySelector(HISTORY_BUTTON)?.getBoundingClientRect();
          if (!seat || Math.abs(parseFloat(node.style.left) - seat.left) > 1 || Math.abs(parseFloat(node.style.top) - seat.top) > 1) continue;
          pending.add(node);
          // The landing waits for the flight, so the door appears as the light arrives, not as it leaves the photo.
          node.addEventListener('animationstart', land, { once: true });
        }
        // Where the animation never starts the element is still removed on a timer: the door shows then.
        for (const node of record.removedNodes) if (pending.delete(node)) land();
      }
    });
    observer.observe(document.body, { childList: true });
    return () => observer.disconnect();
  }, []);
  return [landed, () => setLanded(false)];
}

/** A temporary seat: opening a panel uses the dock's normal selection and focus handoff. */
export function AskPanelRail() {
  const [keptLanded, clearKeptLanded] = useKeptLanded();
  const undoCount = useEditorStore(state => state.history.undoStack.length);
  const redoStack = useEditorStore(state => state.history.redoStack);
  const endedRedoVersion = useSyncExternalStore(subscribeCanvasDraftUndo, documentRedoEndedSnapshot);
  const hasVisibleHistory = undoCount > 0 || (endedRedoVersion >= 0 && visibleDocumentRedoStack(redoStack).length > 0);
  return <aside aria-label="Panels" id="editor-panel-dock" data-ask-panel-rail="true" tabIndex={-1}
    className="col-span-2 flex min-h-0 flex-col items-center gap-1 border-l border-strong bg-panel py-2">
    <AskLaunch />
    {/* Ask's seat moves the focus; the seats below change the layout. */}
    <div aria-hidden="true" data-ask-panel-rail-break="true" className="h-px w-6 shrink-0 bg-border" />
    {ESSENTIAL_PANEL_DOCK_PANEL_IDS.map(panel => {
      const Icon = ICONS[panel];
      const label = essentialPanelDockPanelLabel(panel);
      const isNew = panel === 'history' && keptLanded && hasVisibleHistory;
      return <Tooltip key={panel} content={label} side="left">
        <button type="button" aria-label={isNew ? label + ASK_ENTRY_COPY.historyNew : label} data-ask-panel-rail-button={panel}
          data-ask-panel-rail-new={isNew ? 'true' : undefined}
          className="btn btn-ghost focus-ring mo-press relative grid h-11 w-11 shrink-0 place-items-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary"
          onClick={() => {
            if (panel === 'history') clearKeptLanded();
            useAgentWorkspaceStore.setState({ askDockExpanded: true });
            const editor = useEditorStore.getState();
            // Pro keeps the other panels as the person arranged them; Essentials shows one at a time.
            if (editor.experienceMode === 'essentials') editor.focusPanel(panel);
            else if (editor.collapsedPanels[panel]) editor.togglePanel(panel);
            editor.requestPanelDockFocus(panel);
          }}>
          <Icon aria-hidden="true" className="h-4 w-4" />
          {panel === 'history' ? <DoorMark data-ask-panel-rail-dot="true"
            className={`pointer-events-none absolute right-1.5 top-1.5 transition-opacity duration-150 ease-pro motion-reduce:transition-none ${isNew ? 'opacity-100' : 'opacity-0'}`} /> : null}
        </button>
      </Tooltip>;
    })}
  </aside>;
}
