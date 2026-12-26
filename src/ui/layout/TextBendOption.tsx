import * as Popover from '@radix-ui/react-popover';
import { ChevronDown } from 'lucide-react';
import { Suspense, useState } from 'react';
import { isTextBendActive, type TextBendStyle, type TextContent } from '@/model/Layer';
import { POPOVER_COLLISION_PADDING } from '@/ui/primitives/menuStyles';
import { retryableSurface } from './LazySurfaceBoundary';
import type { TextBendChange } from './TextBendMenu';
import { GHOST_OPTION_BUTTON_CLASS } from './toolOptionsBarCopy';

// Loaded when first needed: the options row is start-up code and most texts stay straight.
const TextBendMenu = retryableSurface(async () => ({ default: (await import('./TextBendMenu')).TextBendMenu }), 'Bend', 'inline');
/** The grip on the photo for the text layer that the Text tool is on. */
export const TextBendHandle = retryableSurface(async () => ({ default: (await import('@/ui/canvas/overlay/TextBendHandle')).TextBendHandle }), 'Bend', 'corner');

/**
 * The Text tool's Bend button for the selected text layer or open text draft; its menu holds the ways and slider, or
 * the place and Flip Side when the words follow a Pen path. Keyed by layer so a way picked while straight stays remembered.
 */
export function TextBendOption({ onChange, onCommit, onReturnFocus, text }: {
  onChange: (next: TextBendChange) => void;
  onCommit: () => void;
  /** Returns keyboard focus to an open inline text draft when the popover closes, so typing and Cmd+Enter keep working. */
  onReturnFocus?: () => void;
  text: TextContent;
}) {
  const { bend } = text;
  const [straightWay, setStraightWay] = useState<TextBendStyle>(bend && bend.style !== 'path' ? bend.style : 'arc');
  const bent = isTextBendActive(bend);
  const label = !bent ? 'Bend' : bend.style === 'path' ? 'On path' : `Bend ${Math.round(bend.amount).toString()}`;
  return (
    <Popover.Root onOpenChange={(open) => { if (!open) onCommit(); }}>
      <Popover.Trigger asChild>
        <button aria-label="Bend" aria-pressed={bent} className={GHOST_OPTION_BUTTON_CLASS + ' flex items-center gap-1 data-[state=open]:bg-active data-[state=open]:text-primary'} type="button">
          {label}
          <ChevronDown aria-hidden="true" className="h-3 w-3 text-muted" />
        </button>
      </Popover.Trigger>
      {/* In a portal: the row and its More menu cut off what overflows them. */}
      <Popover.Portal>
        <Popover.Content
          align="start"
          aria-label="Bend"
          className="z-dialog rounded-floating border border-hairline bg-elevated p-3 text-primary shadow-floating outline-none data-[state=closed]:animate-pop-out data-[state=open]:animate-pop-in"
          collisionPadding={POPOVER_COLLISION_PADDING}
          data-gimpshop-focus-layer="true"
          onCloseAutoFocus={(event) => {
            if (!onReturnFocus) return;
            event.preventDefault();
            onReturnFocus();
          }}
          // Focus the panel, not its first control, whose tooltip would open with it and take the first Escape.
          onOpenAutoFocus={(event) => { event.preventDefault(); (event.currentTarget as HTMLElement | null)?.focus({ preventScroll: true }); }}
          sideOffset={6}
          tabIndex={-1}
        >
          <Suspense fallback={<div className="h-[92px] w-[248px]" />}>
            <TextBendMenu onChange={onChange} onCommit={onCommit} onStraightWay={setStraightWay} straightWay={straightWay} text={text} />
          </Suspense>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
