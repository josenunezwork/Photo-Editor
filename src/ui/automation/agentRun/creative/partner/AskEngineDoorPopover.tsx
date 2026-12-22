import type { ReactNode, RefObject } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { ENGINE_DOOR_COPY } from '@/ui/automation/agentRun/generalImage/engineDoorCopy';
import { EngineDoorCommandOnAsk } from '@/ui/automation/agentRun/generalImage/engineDoorCommandOnAsk';
import { returnEngineDoorFocus } from '@/ui/automation/agentRun/generalImage/engineDoorFocus';

/**
 * Ask's engine door as its own popover under More Options, opened from the menu's Engine… row, the header chip or a job
 * row. It holds the host's engine status (the door's body), so the menu stays three rows and never expands a door.
 */
export function AskEngineDoorPopover({ open, anchor, onClose, children }: Readonly<{
  open: boolean; anchor: RefObject<HTMLElement | null>; onClose: () => void; children: ReactNode;
}>) {
  return <Popover.Root open={open} onOpenChange={next => { if (!next) onClose(); }}>
    <Popover.Anchor virtualRef={anchor as RefObject<HTMLElement>} />
    <Popover.Portal>
      <Popover.Content data-automation-workspace-host="true" data-ask-engine-door="true" aria-label={ENGINE_DOOR_COPY.title} align="end" sideOffset={6} collisionPadding={12}
        onCloseAutoFocus={event => returnEngineDoorFocus(event, anchor.current)}
        className="z-50 grid max-h-[var(--radix-popover-content-available-height)] w-80 max-w-[calc(100vw-24px)] overflow-auto rounded-floating border border-border bg-elevated p-2 [box-shadow:var(--shadow-dialog)]">
        <EngineDoorCommandOnAsk.Provider value={true}>{children}</EngineDoorCommandOnAsk.Provider>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}
