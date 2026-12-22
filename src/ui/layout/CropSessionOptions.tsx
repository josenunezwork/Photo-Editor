import { useId, useState, type KeyboardEvent } from 'react';

import type { CropAspectRatioPreset } from '@/model/EditorValueTypes';
import { useEditorStore } from '@/state/editorStore';
import { useCropSession, type CropOverlay } from '@/tools/cropSession';
import { NumberInput, Select, Tooltip } from '@/ui/primitives';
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
    } else if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      const typed = event.currentTarget.valueAsNumber;
      const amount = (event.key === 'ArrowUp' ? 0.1 : -0.1) * (event.shiftKey ? 10 : 1);
      setDraft(String(Math.min(MAX_ASPECT, Math.max(MIN_ASPECT, Number(((Number.isFinite(typed) ? typed : value) + amount).toFixed(2))))));
      if (invalid) onInvalidChange(false);
    }
  };

  return <NumberInput
    aria-describedby={invalid ? errorId : undefined}
    aria-invalid={invalid || undefined}
    aria-label={label}
    className="!w-12 !px-1.5"
    label=""
    max={MAX_ASPECT}
    min={MIN_ASPECT}
    onBlur={(event) => commit(event.currentTarget)}
    onChange={(event) => { setDraft(event.currentTarget.value); if (invalid) onInvalidChange(false); }}
    onKeyDown={onKeyDown}
    onFocus={(event) => event.currentTarget.select()}
    step="0.1"
    value={draft ?? value}
  />;
}

/** Free has no ratio to turn and equal sides read the same turned, so Flip refuses both and its tooltip says so. */
function ratioCanFlip(session: { custom: boolean; width: number; height: number }, preset: CropAspectRatioPreset): boolean {
  return session.custom ? session.width !== session.height : preset !== 'free' && preset !== '1:1';
}

/** Mounted only while Ratio reads Custom, so a stale out-of-range reason cannot come back with it. */
function CustomAspectFields({ width, height, onCommit }: {
  width: number;
  height: number;
  onCommit: (patch: { width: number } | { height: number }) => void;
}) {
  const [invalid, setInvalid] = useState({ width: false, height: false });
  const errorId = useId();
  return <>
    <CustomAspectInput
      errorId={errorId}
      invalid={invalid.width}
      label={COPY.customWidth}
      onCommit={next => onCommit({ width: next })}
      onInvalidChange={next => setInvalid(current => ({ ...current, width: next }))}
      value={width}
    />
    <span aria-hidden="true" className="text-[12px] text-secondary">:</span>
    <CustomAspectInput
      errorId={errorId}
      invalid={invalid.height}
      label={COPY.customHeight}
      onCommit={next => onCommit({ height: next })}
      onInvalidChange={next => setInvalid(current => ({ ...current, height: next }))}
      value={height}
    />
    {invalid.width || invalid.height ? <span className="whitespace-nowrap text-[11px] leading-none text-ai-error-raised" id={errorId} role="alert">{WORDS.outOfRange}</span> : null}
  </>;
}

/** The lines drawn over the box. A way of looking, so it never touches the box or its ratio. */
export function CropOverlaySelect() {
  const overlay = useCropSession((session) => session.overlay);
  return (
    <div className="flex shrink-0 items-center gap-2">
      <span className="text-[11px] text-secondary">{WORDS.overlay}</span>
      <Select label={WORDS.overlayLabel} onChange={(next) => useCropSession.setState({ overlay: next as CropOverlay })} options={[...WORDS.overlays]} value={overlay} />
    </div>
  );
}

/** Follows the Ratio list, whose Custom choice opens the two side fields. */
export function CropSessionOptions({ restart }: { restart: () => void }) {
  const session = useCropSession();
  const preset = useEditorStore((state) => state.toolOptions.cropAspectRatio);
  const canFlip = ratioCanFlip(session, preset);
  const update = (patch: Partial<typeof session>) => { useCropSession.setState(patch); restart(); };
  return <div className="flex shrink-0 items-center gap-2">
    {session.custom ? <CustomAspectFields height={session.height} onCommit={update} width={session.width} /> : null}
    <Tooltip content={cropOrientationLabel(session, preset)} side="bottom">
      <button aria-disabled={!canFlip || undefined} aria-pressed={session.custom ? undefined : canFlip && session.flipped} className={GHOST_OPTION_BUTTON_CLASS} onClick={() => { if (canFlip) update(session.custom ? { width: session.height, height: session.width } : { flipped: !session.flipped }); }} type="button">{COPY.flip}</button>
    </Tooltip>
  </div>;
}
