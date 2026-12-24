import { useEffect, useState } from 'react';

import { clsx } from 'clsx';
import type { LucideIcon } from 'lucide-react';

import type { ContextualActionBarItemMeta } from '@/lib/shell/contextualActionBar';
import type { ContextualCommandSuggestion } from '@/lib/shell/contextualCommands';
import { iconButtonClassName } from '@/ui/primitives/IconButton';
import { Tooltip } from '@/ui/primitives/Tooltip';

import { stepGlyph } from './stepGlyphs';
import type { StepLookPicture } from './StepLookPicture';

/** The one worded step of a bar on the photo: a drawing and its name on a quiet fill. */
export const WORDED_STEP_CLASS = 'btn btn-ghost focus-ring mo-press inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded bg-button-fill px-2 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:h-11';
export const GLYPH_STEP_CLASS = iconButtonClassName({ className: '[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11', size: 'sm' });
export const STEP_GLYPH_SIZE = 16;

/** Parts a bar's steps by one hairline: what changes the photo, then what changes the selection or adds to it. */
export function StepDivider() {
  return <div aria-hidden="true" className="mx-1 h-4 w-px shrink-0 bg-border" />;
}

/** The photo wearing the look. The code that draws it stays out of start-up: it loads once the editor is idle, and the drawing stands in until then, or for good if it cannot load. */
function StepLook({ Glyph, presetId }: { readonly Glyph: LucideIcon; readonly presetId: string }) {
  const [Picture, setPicture] = useState<typeof StepLookPicture | null>(null);
  useEffect(() => {
    let gone = false;
    const load = () => void import('./StepLookPicture').then((module) => { if (!gone) setPicture(() => module.StepLookPicture); }).catch(() => undefined);
    const idle = typeof requestIdleCallback === 'function';
    const handle = idle ? requestIdleCallback(load, { timeout: 4000 }) : window.setTimeout(load, 1000);
    return () => {
      gone = true;
      if (idle) cancelIdleCallback(handle);
      else window.clearTimeout(handle);
    };
  }, []);
  const glyph = <Glyph size={STEP_GLYPH_SIZE} />;
  return Picture ? <Picture fallback={glyph} presetId={presetId} /> : glyph;
}

interface StepButtonProps {
  readonly endPreview: () => void;
  readonly meta: ContextualActionBarItemMeta;
  readonly onRun: (suggestion: ContextualCommandSuggestion) => void;
  readonly schedulePreview: (suggestion: ContextualCommandSuggestion) => void;
  /** Its name beside the drawing. A step with no drawing always has it. */
  readonly worded: boolean;
}

/** One next step for the thing in hand: a drawing whose name, key and purpose are in the shared tooltip. */
export function StepButton({ endPreview, meta, onRun, schedulePreview, worded }: StepButtonProps) {
  const { ariaLabel, id, label, rationale, shortcut, suggestion } = meta;
  const Glyph = stepGlyph(suggestion);
  const named = worded || !Glyph;
  return (
    <Tooltip content={label} detail={rationale} shortcut={shortcut ?? undefined} side="top">
      <button
        aria-label={ariaLabel}
        className={clsx(named ? WORDED_STEP_CLASS : GLYPH_STEP_CLASS)}
        data-contextual-action={id}
        data-contextual-action-previews={suggestion.preview ? 'true' : undefined}
        onBlur={endPreview}
        onClick={() => {
          endPreview();
          onRun(suggestion);
        }}
        onFocus={() => schedulePreview(suggestion)}
        onPointerEnter={(event) => {
          if (event.pointerType !== 'touch') schedulePreview(suggestion);
        }}
        onPointerLeave={endPreview}
        type="button"
      >
        {!Glyph ? null : suggestion.preview?.kind === 'look'
          ? <StepLook Glyph={Glyph} presetId={suggestion.preview.presetId} />
          : <Glyph size={STEP_GLYPH_SIZE} />}
        {named ? label : null}
      </button>
    </Tooltip>
  );
}
