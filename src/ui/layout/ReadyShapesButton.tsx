import * as Popover from '@radix-ui/react-popover';
import { lazy, Suspense, useState } from 'react';
import type { ReadyShapeKnobMeta } from '@/lib/vector/readyShapeRuntime';
import { createIcon, SOLID } from '@/ui/icons/createIcon';
import { IconButton, ScrubValue, Slider, Tooltip } from '@/ui/primitives';
import { setReadyShapeKnob, useReadyShapeArm } from './readyShapeArm';

// The menu and its drawings load the first time it opens; the options row only carries this button.
const ReadyShapesMenu = lazy(() => import('./ReadyShapesMenu'));

const noopTransaction = () => {};

const ReadyShapesGlyph = createIcon('ready-shapes', [
  ['path', { d: 'M5.5 13.5C3 11.6 1.5 10 1.5 7.9 1.5 6.4 2.6 5.3 3.9 5.3 4.7 5.3 5.2 5.8 5.5 6.4 5.8 5.8 6.3 5.3 7.1 5.3 8.4 5.3 9.5 6.4 9.5 7.9 9.5 10 8 11.6 5.5 13.5Z', ...SOLID }],
  ['path', { d: 'M11.5 1.5 12.4 3.6 14.5 4.5 12.4 5.4 11.5 7.5 10.6 5.4 8.5 4.5 10.6 3.6Z' }],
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

export interface FramedReadyKnobs {
  readonly key: string;
  readonly knobs: readonly ReadyShapeKnobMeta[];
  readonly values: readonly number[];
  readonly onChange: (index: number, value: number) => void;
  readonly onSettle: () => void;
}

/** A ready shape's own numbers: live-edits the selected shape when `framed` is passed, or tunes the next one drawn. */
export function ReadyShapeKnobs({ framed }: { readonly framed?: FramedReadyKnobs | null }) {
  const armedKnobs = useReadyShapeArm((state) => state.armed?.knobs);
  const armedValues = useReadyShapeArm((state) => state.values);
  const knobs = framed ? framed.knobs : armedKnobs;
  const values = framed ? framed.values : armedValues;
  if (!knobs || knobs.length === 0) return null;
  return knobs.map((knob, index) => {
    const value = values[index] ?? knob.start;
    const format = (next: number) => `${Math.round(next)}${knob.unit ?? ''}`;
    const change = (next: number) => (framed ? framed.onChange(index, next) : setReadyShapeKnob(index, next));
    return (
      <div className="flex shrink-0 items-center gap-2" key={`${framed ? `live-${framed.key}` : 'next'}-${knob.label}`} onLostPointerCapture={framed?.onSettle}>
        <Tooltip content={knob.tooltip} side="bottom">
          <div className="flex shrink-0 items-center gap-2">
            <span className="shrink-0 whitespace-nowrap text-[11px] text-secondary">{knob.label}</span>
            <div className="w-16 shrink-0">
              <Slider
                ariaLabel={knob.label}
                defaultValue={knob.start}
                label={knob.label}
                max={knob.max}
                min={knob.min}
                onChange={change}
                onCommit={framed?.onSettle}
                step={1}
                value={value}
                valueText={format(value)}
              />
            </div>
          </div>
        </Tooltip>
        <ScrubValue
          begin={noopTransaction}
          className="w-8 shrink-0 whitespace-nowrap text-left text-[11px]"
          commit={framed?.onSettle ?? noopTransaction}
          defaultValue={knob.start}
          format={format}
          label={knob.label}
          max={knob.max}
          min={knob.min}
          pointerOnly
          preview={change}
          step={1}
          value={value}
        />
      </div>
    );
  });
}
