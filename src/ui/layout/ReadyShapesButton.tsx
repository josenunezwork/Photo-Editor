import * as Popover from '@radix-ui/react-popover';
import { Suspense, useState } from 'react';
import { createIcon, SOLID } from '@/ui/icons/createIcon';
import { IconButton, Tooltip } from '@/ui/primitives';
import { retryableSurface } from './LazySurfaceBoundary';
import { useReadyShapeArm } from './readyShapeArm';

// The menu and its drawings load the first time it opens; the options row only carries this button.
const ReadyShapesMenu = retryableSurface(() => import('./ReadyShapesMenu'), 'Ready Shapes', 'inline');

/** A heart and a bubble. No spark: that one is Ask's. */
const ReadyShapesGlyph = createIcon('ready-shapes', [
  ['path', { d: 'M5.5 14.5C3 12.6 1.25 11 1.25 8.9 1.25 7.4 2.35 6.3 3.7 6.3 4.5 6.3 5.15 6.75 5.5 7.4 5.85 6.75 6.5 6.3 7.3 6.3 8.65 6.3 9.75 7.4 9.75 8.9 9.75 11 8 12.6 5.5 14.5Z', ...SOLID }],
  ['path', { d: 'M9.5 1.75h3.75a1.25 1.25 0 0 1 1.25 1.25v2.25a1.25 1.25 0 0 1-1.25 1.25h-.5v1.75L11 6.5' }],
  ['path', { d: 'M9.5 1.75A1.25 1.25 0 0 0 8.25 3v.75' }],
]);

/** Hearts, bubbles, arrows, badges, signs and frames for the Shape tool, behind one button in its options row. */
export function ReadyShapesButton() {
  const [open, setOpen] = useState(false);
  const armedName = useReadyShapeArm((state) => state.armed?.name ?? null);
  return (
    <Popover.Root onOpenChange={setOpen} open={open}>
      <Tooltip content="Ready shapes" detail={armedName ? `Drawing: ${armedName}` : 'Hearts, bubbles, arrows, badges and more.'} open={open ? false : undefined} side="bottom">
        <Popover.Trigger asChild>
          <IconButton aria-pressed={armedName !== null} label="Ready shapes" size="sm">
            <ReadyShapesGlyph aria-hidden="true" size={16} />
          </IconButton>
        </Popover.Trigger>
      </Tooltip>
      <Popover.Portal>
        <Popover.Content
          align="start"
          aria-label="Ready shapes"
          className="z-dialog flex max-h-[var(--radix-popover-content-available-height)] max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-floating border border-hairline bg-elevated p-3 text-primary shadow-floating outline-none data-[state=closed]:animate-pop-out data-[state=open]:animate-pop-in"
          collisionPadding={8}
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
