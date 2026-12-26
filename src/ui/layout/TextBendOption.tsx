import * as Popover from '@radix-ui/react-popover';
import { lazy, Suspense, useState } from 'react';
import { isTextBendActive, type TextBend, type TextBendStyle } from '@/model/Layer';
import { GHOST_OPTION_BUTTON_CLASS } from './toolOptionsBarCopy';

// The menu loads when it first opens: the options row is start-up code and most texts stay straight.
const TextBendMenu = lazy(async () => ({ default: (await import('./TextBendMenu')).TextBendMenu }));

/**
 * The Text tool's Bend button for the selected text layer or open text draft; its menu holds the ways and slider, or
 * Start and Flip when the words follow a Pen path. Keyed by layer so a way picked while straight stays remembered.
 */
export function TextBendOption({ bend, onChange, onCommit }: {
  bend: TextBend | undefined;
  onChange: (next: TextBend | undefined) => void;
  onCommit: () => void;
}) {
  const [straightWay, setStraightWay] = useState<TextBendStyle>(bend && bend.style !== 'path' ? bend.style : 'arc');
  const bent = isTextBendActive(bend);
  const label = !bent ? 'Bend' : bend.style === 'path' ? 'On path' : `Bend ${Math.round(bend.amount).toString()}`;
  return (
    <Popover.Root onOpenChange={(open) => { if (!open) onCommit(); }}>
      <Popover.Trigger asChild>
        <button aria-label="Bend" aria-pressed={bent} className={GHOST_OPTION_BUTTON_CLASS + ' data-[state=open]:bg-active data-[state=open]:text-primary'} type="button">
          {label}
        </button>
      </Popover.Trigger>
      {/* In a portal: the row and its More menu cut off what overflows them. */}
      <Popover.Portal>
        <Popover.Content
          align="start"
          aria-label="Bend"
          className="z-dialog rounded-floating border border-hairline bg-elevated p-3 text-primary shadow-floating outline-none data-[state=closed]:animate-pop-out data-[state=open]:animate-pop-in"
          collisionPadding={8}
          sideOffset={6}
        >
          <Suspense fallback={<div className="h-[92px] w-[248px]" />}>
            <TextBendMenu bend={bend} onChange={onChange} onCommit={onCommit} onStraightWay={setStraightWay} straightWay={straightWay} />
          </Suspense>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
