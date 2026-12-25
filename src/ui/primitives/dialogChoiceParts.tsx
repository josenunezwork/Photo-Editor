import { useId, useRef, type KeyboardEvent } from 'react';

import { ArrowRight, Check, type LucideIcon } from 'lucide-react';

import { choiceCard } from './choiceCard';
import { DIALOG_SECTION_LABEL_CLASS } from './dialogParts';

// The dialog parts only some dialogs show: start-up loads `dialogParts.tsx` for its confirm dialog.

export interface DialogChoice<T extends string> {
  value: T;
  label: string;
  /** One short line under the label. */
  hint?: string;
  /** A measured figure under the hint. Null keeps its line empty until it is known, so nothing moves when it arrives. */
  figure?: string | null;
  /** The figure is from before the last change; the new one is on its way. */
  figureStale?: boolean;
  icon?: LucideIcon;
  disabled?: boolean;
}

function nextEnabledIndex<T extends string>(choices: readonly DialogChoice<T>[], from: number, step: 1 | -1): number {
  const count = choices.length;
  for (let offset = 1; offset <= count; offset += 1) {
    const index = (((from + step * offset) % count) + count) % count;
    if (!choices[index]?.disabled) return index;
  }
  return from;
}

/**
 * Two to four outcome-changing options as cards: a radiogroup with arrow keys
 * (moving selects, as native radios do) and one tab stop on the selected card.
 */
export function DialogChoiceCards<T extends string>({
  choices,
  label,
  onChange,
  value,
}: {
  choices: readonly DialogChoice<T>[];
  /** Accessible name of the group; also shown as the section label. */
  label: string;
  onChange: (value: T) => void;
  value: T;
}) {
  const labelId = useId();
  const cards = useRef<(HTMLButtonElement | null)[]>([]);
  const selectedIndex = choices.findIndex((choice) => choice.value === value && !choice.disabled);
  const tabIndexOwner = selectedIndex >= 0 ? selectedIndex : choices.findIndex((choice) => !choice.disabled);

  const move = (from: number, event: KeyboardEvent<HTMLButtonElement>) => {
    let target: number | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') target = nextEnabledIndex(choices, from, 1);
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') target = nextEnabledIndex(choices, from, -1);
    else if (event.key === 'Home') target = nextEnabledIndex(choices, -1, 1);
    else if (event.key === 'End') target = nextEnabledIndex(choices, choices.length, -1);
    if (target === null) return;
    event.preventDefault();
    const choice = choices[target];
    if (!choice || choice.disabled) return;
    cards.current[target]?.focus();
    if (choice.value !== value) onChange(choice.value);
  };

  return (
    <div className="flex flex-col gap-2">
      <div className={DIALOG_SECTION_LABEL_CLASS} id={labelId}>{label}</div>
      <div
        aria-labelledby={labelId}
        className="grid gap-2"
        role="radiogroup"
        style={{ gridTemplateColumns: `repeat(${Math.min(Math.max(choices.length, 1), 4).toString()}, minmax(0, 1fr))` }}
      >
        {choices.map((choice, index) => {
          const selected = index === selectedIndex;
          const Icon = choice.icon;
          return (
            <button
              aria-checked={selected}
              aria-disabled={choice.disabled || undefined}
              className={
                'relative flex min-w-0 flex-col items-start gap-1 rounded-floating p-3 text-left ' + choiceCard(selected) +
                (choice.disabled ? ' cursor-not-allowed opacity-dim active:scale-100' : '')
              }
              key={choice.value}
              onClick={() => {
                if (!choice.disabled && choice.value !== value) onChange(choice.value);
              }}
              onKeyDown={(event) => move(index, event)}
              ref={(node) => {
                cards.current[index] = node;
              }}
              role="radio"
              tabIndex={index === tabIndexOwner ? 0 : -1}
              type="button"
            >
              {Icon ? (
                <span
                  aria-hidden="true"
                  className={`mb-1 flex h-7 w-7 items-center justify-center rounded ${selected ? 'bg-action text-on-action' : 'bg-control-fill-hover text-secondary'}`}
                >
                  <Icon className="h-4 w-4" strokeWidth={2} />
                </span>
              ) : null}
              <span className="max-w-full truncate text-[13px] font-medium text-primary">{choice.label}</span>
              {choice.hint ? <span className="max-w-full text-[11px] leading-4 text-muted">{choice.hint}</span> : null}
              {choice.figure === undefined ? null : <span className="numeric h-4 max-w-full whitespace-nowrap text-[11px] leading-4 tabular-nums text-secondary">
                {choice.figure === null ? null : <span className={`animate-fade-in${choice.figureStale ? ' opacity-50' : ''}`}>{choice.figure}</span>}
              </span>}
              {selected ? (
                <span
                  aria-hidden="true"
                  className="absolute right-2 top-2 flex h-4 w-4 animate-pop-in items-center justify-center rounded-full bg-action text-on-action"
                >
                  <Check className="h-2.5 w-2.5" strokeWidth={3} />
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export interface DialogPreviewImage {
  src: string;
  /** Names the photo; an empty string marks a purely decorative thumbnail. */
  alt: string;
}

const PREVIEW_THUMB_CLASS = 'h-14 w-14 shrink-0 rounded bg-inset object-cover';

/**
 * What will happen: thumbnails of the photos the dialog acts on with a "+N"
 * chip for the rest, or a before → after pair.
 */
export function DialogPreviewStrip(
  props:
    | { label: string; images: readonly DialogPreviewImage[]; total?: number; max?: number }
    | { label: string; before: DialogPreviewImage; after: DialogPreviewImage },
) {
  if ('before' in props) {
    return (
      <div aria-label={props.label} className="flex items-center gap-3" role="group">
        <img alt={props.before.alt} className="h-[72px] w-[72px] rounded bg-inset object-cover" src={props.before.src} />
        <ArrowRight aria-hidden="true" className="h-4 w-4 shrink-0 text-muted" />
        <img alt={props.after.alt} className="h-[72px] w-[72px] rounded bg-inset object-cover" src={props.after.src} />
      </div>
    );
  }
  const max = Math.max(1, props.max ?? 5);
  const shown = props.images.slice(0, max);
  const total = Math.max(props.total ?? props.images.length, shown.length);
  const more = total - shown.length;
  return (
    <ul aria-label={props.label} className="flex items-center gap-2">
      {shown.map((image, index) => (
        <li key={`${image.src}-${index.toString()}`}>
          <img alt={image.alt} className={PREVIEW_THUMB_CLASS} src={image.src} />
        </li>
      ))}
      {more > 0 ? (
        <li className="rounded-full bg-control-fill px-2 py-0.5 text-[11px] font-medium tabular-nums text-secondary">
          <span aria-hidden="true">+{more}</span>
          <span className="sr-only">{`and ${more.toString()} more`}</span>
        </li>
      ) : null}
    </ul>
  );
}
