import { measureTextEditingLayout, textFrameBox } from '@/lib/text/textFrame';
import { TEXT_BEND_STYLES, type TextBendStyle, type TextContent } from '@/model/Layer';
import { BUTTON_GHOST, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { Slider } from '@/ui/primitives/Slider';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';

export type TextBendChange = Partial<Pick<TextContent, 'bend' | 'x' | 'y'>>;

const WAY_WORDS: Readonly<Record<TextBendStyle, { label: string; tooltip: string }>> = {
  arc: { label: 'Arc', tooltip: 'Along a curve, at 100 half a circle' },
  circle: { label: 'Circle', tooltip: 'Round a circle, at 100 closed. More lines run inside' },
  wave: { label: 'Wave', tooltip: 'Up and down' },
};

/** How far straight words bend when a way is picked: enough to see at once what it does. */
const PICKED: Readonly<Record<TextBendStyle, number>> = { arc: 50, circle: 100, wave: 50 };

/** The words off their path: straight, with their middle where it was. */
function straightened(text: TextContent): TextBendChange {
  const straight = { ...text, bend: undefined };
  const was = textFrameBox(text, measureTextEditingLayout(text)), now = textFrameBox(straight, measureTextEditingLayout(straight));
  return { bend: undefined, x: Math.round(text.x + was.x + was.w / 2 - now.x - now.w / 2), y: Math.round(text.y + was.y + was.h / 2 - now.y - now.h / 2) };
}

/**
 * The Bend menu's inside, loaded the first time it opens. A drag of a slider is one Undo step; picking a way or
 * flipping a path is one. Straight words show no way, and the slider bends them the way they were bent last.
 */
export function TextBendMenu({ onChange, onCommit, onStraightWay, straightWay, text }: {
  onChange: (next: TextBendChange) => void;
  onCommit: () => void;
  onStraightWay: (way: TextBendStyle) => void;
  straightWay: TextBendStyle;
  text: TextContent;
}) {
  const { align, bend } = text;
  const path = bend?.style === 'path' ? bend : null;
  const curve = bend && bend.style !== 'path' ? bend : { amount: 0, style: straightWay };
  const change = (next: TextBendChange) => { onChange(next); onCommit(); };
  const value = Math.round(path ? path.start * 100 : curve.amount);
  const slide = (next: number) => {
    if (path) { onChange({ bend: { ...path, start: next / 100 } }); return; }
    onStraightWay(curve.style);
    onChange({ bend: { ...curve, amount: next } });
  };
  const label = path ? 'Place on path' : 'Bend';
  return (
    <div className="flex w-[248px] flex-col gap-3">
      {path ? null : (
        <ToggleGroup
          items={TEXT_BEND_STYLES.map((style) => ({ ...WAY_WORDS[style], value: style }))}
          label="Way to bend"
          onValueChange={(next) => {
            const style = next as TextBendStyle;
            onStraightWay(style);
            change({ bend: { style, amount: curve.amount || PICKED[style] } });
          }}
          value={curve.amount ? curve.style : ''}
        />
      )}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between text-[11px] text-secondary">
          <span aria-hidden="true">{label}</span>
          <span aria-hidden="true" className="tabular-nums text-primary">{path ? `${value.toString()}%` : value}</span>
        </div>
        <Slider
          defaultValue={path ? 50 : 0}
          label={label}
          max={100}
          min={path ? 0 : -100}
          onChange={slide}
          // The last tick already showed this value: a second write would paint and upload it again.
          onCommit={(next) => { if (next !== value) slide(next); onCommit(); }}
          origin={path ? undefined : 0}
          tooltip={path ? 'Where the words stand on the path. The dot on the photo moves them too' : 'Below 0 bends the other way. The grip on the photo bends too'}
          value={value}
        />
      </div>
      {path ? (
        <div className="flex gap-2">
          <button
            className={`${BUTTON_SECONDARY} flex-1`}
            // The other way round, the place counts from the other end: centered words stay where they are.
            onClick={() => change({ bend: { style: 'path', path: path.path, start: align === 'center' ? 1 - path.start : path.start, ...(path.flip ? {} : { flip: true }) } })}
            title="Put the words on the other side of the path"
            type="button"
          >Flip Side</button>
          <button className={BUTTON_GHOST} onClick={() => change(straightened(text))} title="Take the words off the path" type="button">Straight</button>
        </div>
      ) : null}
    </div>
  );
}
