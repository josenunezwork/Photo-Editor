import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { useEffect, useState, type RefObject } from 'react';

import { openedPhotoOf } from '@/lib/effect/openedPhoto';
import { chosenBeforeOf, chosenBefore } from '@/lib/effect/chosenBefore';
import { stepOriginOf, takeOutRefusal } from '@/lib/history/stepOrigins';
import { currentHistoryIndex, type Command } from '@/state/history';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { MENU_PLACEMENT, MENU_ROW_CLASS, MENU_ROW_DIM_CLASS, MENU_ROW_STACKED_CLASS, MENU_SURFACE_CLASS } from '@/ui/primitives/menuStyles';

import { HISTORY_STEP_MENU_COPY as COPY } from './historyStepMenuCopy';
import { markForHistoryBrush, showStepAsBefore, takeOutStep } from './historyStepActions';

interface OpenMenu { readonly index: number; readonly command: Command | null; readonly name: string; readonly x: number; readonly y: number }

/** Right-click, or the menu key, on a History row. It listens on the timeline, so the rows do not re-render for it. */
export function HistoryStepMenu({ nameAt, timelineRef }: Readonly<{
  nameAt: (index: number) => string | null; timelineRef: RefObject<HTMLElement | null>;
}>) {
  const actions = useCanvasActions();
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  useEffect(() => {
    const timeline = timelineRef.current;
    if (!timeline) return undefined;
    const open = (event: MouseEvent) => {
      const row = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-history-index]') : null;
      if (!row) return;
      event.preventDefault();
      const index = Number(row.dataset.historyIndex);
      const { undoStack, redoStack } = useEditorStore.getState().history;
      const box = row.getBoundingClientRect();
      const pointed = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
      setMenu({
        index, name: nameAt(index) ?? '', command: undoStack[index] ?? redoStack[undoStack.length + redoStack.length - 1 - index] ?? null,
        x: pointed ? event.clientX : box.left + 24, y: pointed ? event.clientY : box.bottom,
      });
    };
    timeline.addEventListener('contextmenu', open);
    return () => timeline.removeEventListener('contextmenu', open);
  }, [nameAt, timelineRef]);

  const { document, history } = useEditorStore.getState();
  if (!menu || !document) return null;
  const now = currentHistoryIndex(history);
  const undone = menu.index > now;
  const refusal = undone ? 'undone' : takeOutRefusal(document, stepOriginOf(menu.command));
  const chosen = chosenBeforeOf(document.id);
  const isChosen = chosen !== null && chosen.step === menu.command;
  const report = (text: string | null) => { if (text) actions?.showToast(text, 'info'); };
  const beforeReason = undone ? COPY.refused.undone : menu.index === now ? COPY.alreadyShown : null;

  return (
    <DropdownMenu.Root onOpenChange={(open) => { if (!open) setMenu(null); }} open>
      <DropdownMenu.Trigger asChild><span aria-hidden="true" className="pointer-events-none fixed h-0 w-0" style={{ left: menu.x, top: menu.y }} /></DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content {...MENU_PLACEMENT} align="start" aria-label={COPY.menu} className={'min-w-[200px] ' + MENU_SURFACE_CLASS} data-gimpshop-focus-layer="true"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            timelineRef.current?.querySelector<HTMLElement>(`[data-history-index="${String(menu.index)}"]`)?.focus({ preventScroll: true });
          }}>
          {menu.index >= 0 ? <Row label={COPY.takeOut} reason={refusal && COPY.refused[refusal]}
            run={() => {
              const name = takeOutStep(menu.command);
              if (name !== null) actions?.showToast(COPY.takenOut(name), 'success');
            }} /> : null}
          {isChosen && openedPhotoOf(document.id)
            ? <Row label={COPY.openedAsBefore} run={() => { chosenBefore.setState({ chosen: null }); }} />
            : <Row label={COPY.asBefore} reason={beforeReason} run={() => { showStepAsBefore(menu.index, menu.name, report); }} />}
          <Row label={COPY.forHistoryBrush} reason={undone ? COPY.refused.undone : null} run={() => {
            markForHistoryBrush(menu.command);
            useEditorStore.getState().setActiveTool('historyBrush');
          }} />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function Row({ label, reason = null, run }: Readonly<{ label: string; reason?: string | null; run: () => void }>) {
  return <DropdownMenu.Item className={`${MENU_ROW_CLASS} ${MENU_ROW_STACKED_CLASS}`} disabled={reason !== null} onSelect={run}>
    <span className={MENU_ROW_DIM_CLASS}>{label}</span>
    {reason ? <span className="text-[11px] text-muted">{reason}</span> : null}
  </DropdownMenu.Item>;
}
