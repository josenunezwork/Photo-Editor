import * as Popover from '@radix-ui/react-popover';
import { Suspense, useState } from 'react';
import { createIcon, SOLID } from '@/ui/icons/createIcon';
import { IconButton, Tooltip } from '@/ui/primitives';
import { POPOVER_COLLISION_PADDING } from '@/ui/primitives/menuStyles';
import { retryableSurface } from './LazySurfaceBoundary';
import { useReadyShapeArm } from './readyShapeArm';

// The menu and its drawings load the first time it opens; the options row only carries this button.
const ReadyShapesMenu = retryableSurface(() => import('./ReadyShapesMenu'), 'Ready Shapes', 'inline');

/** A heart and a bubble, solid as in the menu. No spark: that one is Ask's. */
const ReadyShapesGlyph = createIcon('ready-shapes', [
  ['path', { d: 'M4.6 15C2.3 13.2.8 11.9.8 10 .8 8.6 1.8 7.6 3 7.6 3.7 7.6 4.3 8 4.6 8.6 4.9 8 5.5 7.6 6.2 7.6 7.4 7.6 8.4 8.6 8.4 10 8.4 11.9 6.9 13.2 4.6 15Z', ...SOLID }],
  ['path', { d: 'M8.5 1h5.25a1.5 1.5 0 0 1 1.5 1.5v2.75a1.5 1.5 0 0 1-1.5 1.5v2.5l-2.75-2.5H8.5A1.5 1.5 0 0 1 7 5.25V2.5A1.5 1.5 0 0 1 8.5 1Z', ...SOLID }],
]);

/** Hearts, bubbles, arrows, badges, signs and frames for the Shape tool, behind one button in its options row. */
export function ReadyShapesButton() {
  const [open, setOpen] = useState(false);
  const armedName = useReadyShapeArm((state) => state.armed?.name ?? null);
  return (
    <Popover.Root onOpenChange={setOpen} open={open}>
      <Tooltip content="Ready shapes" detail={armedName ? `Drawing: ${armedName}` : 'Hearts, bubbles, arrows, badges and more.'} open={open ? false : undefined} side="bottom">
        <Popover.Trigger asChild>
          <IconButton active={armedName !== null} label="Ready shapes" size="sm">
            <ReadyShapesGlyph aria-hidden="true" size={16} />
          </IconButton>
        </Popover.Trigger>
      </Tooltip>
      <Popover.Portal>
        <Popover.Content
          align="start"
          aria-label="Ready shapes"
          className="z-dialog flex max-h-[var(--radix-popover-content-available-height)] max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-floating border border-hairline bg-elevated p-3 text-primary shadow-floating outline-none data-[state=closed]:animate-pop-out data-[state=open]:animate-pop-in"
          collisionPadding={POPOVER_COLLISION_PADDING}
          data-gimpshop-focus-layer="true"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            (event.currentTarget as HTMLElement | null)?.focus({ preventScroll: true });
          }}
          sideOffset={6}
          tabIndex={-1}
        >
          <Suspense fallback={<div className="h-[340px] w-[264px]" />}>
            <ReadyShapesMenu onPicked={() => setOpen(false)} />
          </Suspense>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
