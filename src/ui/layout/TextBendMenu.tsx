import { Slider } from '@/ui/primitives/Slider';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';
import { TEXT_BEND_STYLES, type TextBend, type TextBendStyle } from '@/model/Layer';

const WAY_WORDS: Readonly<Record<TextBendStyle, { label: string; tooltip: string }>> = {
  arc: { label: 'Arc', tooltip: 'The words follow a curve. At 100 it is half a circle.' },
  circle: { label: 'Circle', tooltip: 'The words go round a circle. At 100 they close it. More lines run inside.' },
  wave: { label: 'Wave', tooltip: 'The words rise and fall.' },
};

/**
 * The Bend menu's inside, loaded the first time it opens. A drag of a slider is one Undo step; picking a way or
 * flipping a path is one. A way picked while the words are straight is only remembered until they bend.
 */
export function TextBendMenu({ bend, onChange, onCommit, onStraightWay, straightWay }: {
  bend: TextBend | undefined;
  onChange: (next: TextBend | undefined) => void;
  onCommit: () => void;
  onStraightWay: (way: TextBendStyle) => void;
  straightWay: TextBendStyle;
}) {
  if (bend?.style === 'path') {
    const startPercent = Math.round(bend.start * 100);
    return (
      <div className="flex w-[248px] flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          <div className="flex items-baseline justify-between text-[11px] text-secondary">
            <span aria-hidden="true">Start on path</span>
            <span aria-hidden="true" className="tabular-nums text-primary">{startPercent}%</span>
          </div>
          <Slider
            defaultValue={0}
            label="Start on path"
            max={100}
            min={0}
            onChange={(value) => onChange({ ...bend, start: value / 100 })}
            onCommit={(value) => { if (value !== startPercent) onChange({ ...bend, start: value / 100 }); onCommit(); }}
            tooltip="Where the words start along the path. You can also drag the dot on the path."
            value={startPercent}
          />
        </div>
        <div className="flex items-center gap-2">
          <button
            aria-pressed={Boolean(bend.flip)}
            className="btn btn-quiet focus-ring mo-press flex-1 rounded border border-transparent bg-button-fill px-2.5 py-1.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover aria-pressed:border-strong aria-pressed:bg-active"
            onClick={() => {
              const next: TextBend = bend.flip
                ? { style: 'path', path: bend.path, start: bend.start }
                : { style: 'path', path: bend.path, start: bend.start, flip: true };
              onChange(next);
              onCommit();
            }}
            title="Put the words on the other side of the path"
            type="button"
          >
            Flip side
          </button>
          <button
            className="btn btn-quiet focus-ring mo-press rounded bg-button-fill px-2.5 py-1.5 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill-hover hover:text-primary"
            onClick={() => {
              onChange(undefined);
              onCommit();
            }}
            title="Take the words off the path"
            type="button"
          >
            Straight
          </button>
        </div>
      </div>
    );
  }

  const way = bend?.style ?? straightWay;
  const amount = bend?.amount ?? 0;
  const set = (next: TextBend) => {
    if (next.style !== 'path') onStraightWay(next.style);
    onChange(next);
  };
  return (
    <div className="flex w-[248px] flex-col gap-3">
      <ToggleGroup
        items={TEXT_BEND_STYLES.map((style) => ({ ...WAY_WORDS[style], value: style }))}
        label="Way to bend"
        onValueChange={(next) => {
          if (!amount) { onStraightWay(next as TextBendStyle); return; }
          set({ style: next as TextBendStyle, amount });
          onCommit();
        }}
        value={way}
      />
      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between text-[11px] text-secondary">
          <span aria-hidden="true">Bend</span>
          <span aria-hidden="true" className="tabular-nums text-primary">{Math.round(amount)}</span>
        </div>
        <Slider
          defaultValue={0}
          label="Bend"
          max={100}
          min={-100}
          onChange={(value) => set({ style: way, amount: value })}
          // The last tick already showed this value: a second write would paint and upload it again.
          onCommit={(value) => { if (value !== amount) set({ style: way, amount: value }); onCommit(); }}
          origin={0}
          tooltip="0 is straight. 100 is the most. Below 0 bends the other way."
          value={amount}
        />
      </div>
    </div>
  );
}
