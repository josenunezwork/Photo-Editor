import type { ComponentProps, MouseEvent, ReactNode } from 'react';

import { clsx } from 'clsx';
import type { LucideIcon } from 'lucide-react';

import type { MoveAutoSelect } from '@/model/EditorValueTypes';
import { BACKGROUND_REPLACEMENT_COPY as BACKGROUND } from '@/lib/selection/backgroundReplacementCopy';
import { SUBJECT_SELECTION_COPY as SUBJECT } from '@/lib/selection/subjectSelectionCopy';
import { CropToSelection, SelectBackground, SelectSubject } from '@/ui/icons/glyphs/selection';
import { Reset } from '@/ui/icons/glyphs/correct';
import { IconButton } from '@/ui/primitives/IconButton';
import { SwitchFace } from '@/ui/primitives/Switch';
import { ToggleGroup, type ToggleGroupItem } from '@/ui/primitives/ToggleGroup';
import { Tooltip } from '@/ui/primitives/Tooltip';

import { AUTO_SELECT_GLYPHS } from './optionGlyphs';
import { GHOST_OPTION_BUTTON_CLASS, MORE_OWN_LABEL_CLASS, toolOptionsBarCopy as COPY } from './toolOptionsBarCopy';

/** A choice as drawings: each says its name and its one line in the tooltip, and keeps its spoken name. */
export function GlyphSegment({ glyphs, items, showLabels = false, ...group }: Omit<ComponentProps<typeof ToggleGroup>, 'items'> & {
  glyphs: Readonly<Record<string, LucideIcon>>; items: readonly ToggleGroupItem[]; showLabels?: boolean | 'wide';
}) {
  const wideOnly = showLabels === 'wide';
  return (
    <ToggleGroup
      {...group}
      items={items.map(({ tooltip, ...item }) => {
        const Glyph = glyphs[item.value];
        if (!Glyph) return { ...item, tooltip };
        return {
          ...item,
          detail: tooltip,
          icon: <Glyph aria-hidden="true" size={16} />,
          iconOnly: !showLabels,
          ...(wideOnly ? { labelClassName: 'hidden min-[1360px]:inline' } : {}),
          ...(wideOnly || tooltip ? { tooltip: item.label } : {}),
        };
      })}
    />
  );
}

/** One action as a drawing. While `refusal` says why not, it stays reachable and does nothing. */
export function GlyphAction({ detail, glyph: Glyph, label, onPress, refusal, showLabel = false }: {
  detail: string; glyph: LucideIcon;
  label: string;
  onPress: (event: MouseEvent<HTMLButtonElement>) => void; refusal?: string | null; showLabel?: boolean;
}) {
  return (
    <Tooltip content={label} detail={refusal ?? detail} side="bottom">
      {showLabel ? (
        <button
          aria-disabled={refusal ? true : undefined}
          aria-label={label}
          className={clsx(GHOST_OPTION_BUTTON_CLASS, 'inline-flex items-center gap-1.5', refusal && 'cursor-not-allowed opacity-dim hover:bg-transparent hover:text-secondary')}
          onClick={(event) => { if (!refusal) onPress(event); }}
          type="button"
        >
          <Glyph aria-hidden="true" size={16} />
          <span>{label}</span>
        </button>
      ) : (
        <IconButton
          aria-disabled={refusal ? true : undefined}
          className={clsx('[[data-options-more-content]_&]:-ml-1.5', refusal && 'cursor-not-allowed opacity-dim hover:bg-transparent hover:text-secondary')}
          label={label}
          onClick={(event) => { if (!refusal) onPress(event); }}
          size="sm"
        >
          <Glyph aria-hidden="true" size={16} />
        </IconButton>
      )}
    </Tooltip>
  );
}

export function OptionSwitchButton({ meta, onToggle, pressed }: {
  meta: { ariaLabel?: string; label: string; tooltip: ReactNode }; onToggle: () => void; pressed: boolean;
}) {
  return (
    <Tooltip content={meta.tooltip} side="bottom">
      <button aria-checked={pressed} aria-label={meta.ariaLabel ?? meta.label} className="focus-ring group/switch -mx-2 flex h-7 shrink-0 items-center gap-2 rounded px-2 text-[11px] [[data-options-more-content]_&]:mx-0 [[data-options-more-content]_&]:px-0" onClick={onToggle} role="switch" type="button">
        <span className={clsx('whitespace-nowrap text-secondary transition-colors duration-[var(--mo-hover)] ease-pro group-hover/switch:text-primary', MORE_OWN_LABEL_CLASS)}>{meta.label}</span>
        <SwitchFace on={pressed} />
      </button>
    </Tooltip>
  );
}

/** Off picks up the selected layer. Choosing what to pick up turns it on, so a switch and two drawings say all three. */
export function MoveAutoSelectControl({ onChange, value }: { onChange: (value: MoveAutoSelect) => void; value: MoveAutoSelect }) {
  const words = COPY.moveAutoSelect;
  return (
    <div className="flex items-center gap-3">
      <OptionSwitchButton
        meta={{ label: words.caption, tooltip: value === 'off' ? words.turnOn : words.turnOff }}
        onToggle={() => onChange(value === 'off' ? 'layer' : 'off')}
        pressed={value !== 'off'}
      />
      <GlyphSegment glyphs={AUTO_SELECT_GLYPHS} items={words.targets} label={words.label} onValueChange={(next) => onChange(next as MoveAutoSelect)} value={value} />
    </div>
  );
}

/** These keep their words: they are what works in a selection tool's row without a drag. */
export function SubjectSelectActions({ combineHint, disabled, onReplaceBackground, onSelect }: {
  combineHint: string; disabled: boolean; onReplaceBackground: () => void;
  onSelect: (target: 'subject' | 'background', event: MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <div className="flex items-center gap-1">
      <Tooltip content={SUBJECT.subjectHint + combineHint} side="bottom">
        <button aria-disabled={disabled} aria-label={SUBJECT.subject} className={GHOST_OPTION_BUTTON_CLASS + ' flex items-center gap-1.5'} onClick={(event) => onSelect('subject', event)} type="button">
          <SelectSubject aria-hidden="true" size={16} />
          {SUBJECT.subjectShort}
        </button>
      </Tooltip>
      <Tooltip content={SUBJECT.backgroundHint + combineHint} side="bottom">
        <button aria-disabled={disabled} aria-label={SUBJECT.background} className={GHOST_OPTION_BUTTON_CLASS + ' flex items-center gap-1.5'} onClick={(event) => onSelect('background', event)} type="button">
          <SelectBackground aria-hidden="true" size={16} />
          {SUBJECT.backgroundShort}
        </button>
      </Tooltip>
      <Tooltip content={BACKGROUND.hint} side="bottom">
        <button aria-disabled={disabled} className={GHOST_OPTION_BUTTON_CLASS} onClick={() => { if (!disabled) onReplaceBackground(); }} type="button">{BACKGROUND.menu}</button>
      </Tooltip>
    </div>
  );
}

/** Where the crop frame starts from. */
export function CropFrameActions({ hasSelection, start }: {
  hasSelection: boolean; start?: (from: 'canvas' | 'selection', opener: HTMLElement) => void;
}) {
  const closed = start ? null : COPY.cropEntryUnavailableHint;
  return (
    <div className="flex items-center">
      <GlyphAction detail={COPY.cropStartCanvasHint} glyph={Reset} label={COPY.cropStartCanvasAria} onPress={(event) => start?.('canvas', event.currentTarget)} refusal={closed} />
      <GlyphAction
        detail={COPY.cropStartSelectionHint} glyph={CropToSelection} label={COPY.cropStartSelectionAria}
        onPress={(event) => start?.('selection', event.currentTarget)}
        refusal={closed ?? (hasSelection ? null : COPY.cropSelectionUnavailableHint)}
      />
    </div>
  );
}
