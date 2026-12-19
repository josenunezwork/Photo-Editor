import { useId, useState, type KeyboardEvent } from 'react';

import type { CropAspectRatioPreset } from '@/model/EditorValueTypes';
import { useEditorStore } from '@/state/editorStore';
import { useCropSession } from '@/tools/cropSession';
import { Tooltip } from '@/ui/primitives';
import { GHOST_OPTION_BUTTON_CLASS } from './toolOptionsBarCopy';
import { cropActionStripCopy as COPY } from '@/ui/canvas/overlay/cropActionStripCopy';
import { cropSessionOptionsCopy as WORDS } from './cropSessionOptionsCopy';

const MIN_ASPECT = 0.01;
const MAX_ASPECT = 10000;

function formatSide(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/** The Flip tooltip: which way the crop ratio runs now, from the same inputs `sessionCropRatio` reads. */
export function cropOrientationLabel(
  session: { custom: boolean; width: number; height: number; flipped: boolean },
  preset: CropAspectRatioPreset,
): string {
  if (!session.custom && preset === 'free') return WORDS.freeRatio;
  if (!session.custom && preset === 'original') return session.flipped ? WORDS.originalRatioTurned : WORDS.originalRatio;
  const [baseWidth, baseHeight] = session.custom ? [session.width, session.height] : preset.split(':').map(Number) as [number, number];
  const [width, height] = session.flipped ? [baseHeight, baseWidth] : [baseWidth, baseHeight];
  const orientation = width > height ? WORDS.landscape : width < height ? WORDS.portrait : WORDS.square;
  return WORDS.now(formatSide(width), formatSide(height), orientation);
}

function CustomAspectInput({ label, value, onCommit, onInvalidChange, errorId, invalid }: {
  label: string;
  value: number;
  onCommit: (value: number) => void;
  onInvalidChange: (invalid: boolean) => void;
  errorId: string;
  invalid: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);

  // A blank field is an abandoned edit and reverts; any other unusable value stays put with a reason.
  const commit = (input: HTMLInputElement) => {
    if (draft === null) return;
    if (draft.trim() === '') { setDraft(null); onInvalidChange(false); return; }
    const next = input.valueAsNumber;
    if (!(next >= MIN_ASPECT && next <= MAX_ASPECT)) { onInvalidChange(true); return; }
    setDraft(null);
    onInvalidChange(false);
    if (next !== value) onCommit(next);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter') {
      // The canvas applies the crop on a window-level Enter; this field's Enter only commits the field.
      event.preventDefault();
      event.stopPropagation();
      commit(event.currentTarget);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setDraft(null);
      onInvalidChange(false);
    }
  };

  return <input
    aria-describedby={invalid ? errorId : undefined}
    aria-invalid={invalid || undefined}
    aria-label={label}
    className="focus-ring h-7 w-12 rounded bg-control-fill px-1.5 text-[12px] text-primary numeric transition-colors duration-150 ease-pro hover:bg-control-fill-hover aria-[invalid=true]:ring-1 aria-[invalid=true]:ring-danger"
    max={MAX_ASPECT}
    min={MIN_ASPECT}
    onBlur={(event) => commit(event.currentTarget)}
    onChange={(event) => { setDraft(event.currentTarget.value); if (invalid) onInvalidChange(false); }}
    onKeyDown={onKeyDown}
    step="0.1"
    type="number"
    value={draft ?? value}
  />;
}

export function CropSessionOptions({ restart }: { restart: () => void }) {
  const session = useCropSession();
  const preset = useEditorStore((state) => state.toolOptions.cropAspectRatio);
  const [invalid, setInvalid] = useState({ width: false, height: false });
  const errorId = useId();
  const update = (patch: Partial<typeof session>) => { useCropSession.setState(patch); restart(); };
  const button = GHOST_OPTION_BUTTON_CLASS;
  const showReason = session.custom && (invalid.width || invalid.height);
  return <div className="flex shrink-0 items-center gap-2">
    <button aria-pressed={session.custom} className={button} onClick={() => { setInvalid({ width: false, height: false }); update({ custom: !session.custom }); }} type="button">{COPY.custom}</button>
    {session.custom ? <>
      <CustomAspectInput
        errorId={errorId}
        invalid={invalid.width}
        label={COPY.customWidth}
        onCommit={width => update({ width })}
        onInvalidChange={width => setInvalid(current => ({ ...current, width }))}
        value={session.width}
      />
      <span aria-hidden="true">:</span>
      <CustomAspectInput
        errorId={errorId}
        invalid={invalid.height}
        label={COPY.customHeight}
        onCommit={height => update({ height })}
        onInvalidChange={height => setInvalid(current => ({ ...current, height }))}
        value={session.height}
      />
    </> : null}
    {showReason ? <span className="whitespace-nowrap text-[11px] leading-none text-ai-error-raised" id={errorId} role="alert">{WORDS.outOfRange}</span> : null}
    <Tooltip content={cropOrientationLabel(session, preset)} side="bottom">
      <button aria-pressed={session.flipped} className={button} onClick={() => update({ flipped: !session.flipped })} type="button">{COPY.flip}</button>
    </Tooltip>
  </div>;
}
