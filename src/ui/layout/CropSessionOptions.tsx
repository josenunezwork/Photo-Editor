import { useId, useState, type KeyboardEvent } from 'react';

import { Ratio } from 'lucide-react';

import type { CropAspectRatioPreset } from '@/model/EditorValueTypes';
import { useEditorStore } from '@/state/editorStore';
import { cropAspectRatioValue } from '@/tools/cropPresets';
import { useCropSession, type CropOverlay } from '@/tools/cropSession';
import { NumberInput, Select, ToggleGroup, Tooltip } from '@/ui/primitives';
import { BUTTON_ICON } from '@/ui/primitives/buttonStyles';
import { cropActionStripCopy as COPY } from '@/ui/canvas/overlay/cropActionStripCopy';
import { cropSessionOptionsCopy as WORDS } from './cropSessionOptionsCopy';

const MIN_ASPECT = 0.01;
const MAX_ASPECT = 10000;

function formatSide(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/** The turn button's tooltip: which way the crop ratio runs now, from the same inputs `sessionCropRatio` reads. */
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
  onCommit: (value: number, field: HTMLElement) => void;
  onInvalidChange: (invalid: boolean) => void;
  errorId: string;
  invalid: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);

  // A blank field is an abandoned edit and reverts; any other unusable value stays put with a reason.
  const commit = (input: HTMLInputElement) => {
    if (input.validity.badInput) { onInvalidChange(true); return; }
    if (draft === null) return;
    if (draft.trim() === '') { setDraft(null); onInvalidChange(false); return; }
    const next = input.valueAsNumber;
    if (!(next >= MIN_ASPECT && next <= MAX_ASPECT)) { onInvalidChange(true); return; }
    setDraft(null);
    onInvalidChange(false);
    if (next !== value) onCommit(next, input);
  };

  // Chromium keeps `value === ""` when non-numeric text ("e", "--") flips `validity.badInput`, so React's onChange can miss it.
  const syncLive = (input: HTMLInputElement) => {
    const text = input.value;
    setDraft(text);
    if (input.validity.badInput) { if (!invalid) onInvalidChange(true); return; }
    if (text.trim() === '') { if (invalid) onInvalidChange(false); return; }
    const next = input.valueAsNumber;
    const outOfRange = !Number.isFinite(next) || !(next >= MIN_ASPECT && next <= MAX_ASPECT);
    if (outOfRange !== invalid) onInvalidChange(outOfRange);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter') {
      // The canvas applies the crop on a window-level Enter; this field's Enter only commits the field.
      event.preventDefault();
      event.stopPropagation();
      const input = event.currentTarget;
      const typed = input.valueAsNumber;
      // Leaving commits, and the next Enter is the crop's. A refused figure keeps the caret beside its reason.
      if (!input.validity.badInput && (draft === null || (typed >= MIN_ASPECT && typed <= MAX_ASPECT))) input.blur();
      else commit(input);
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
    onChange={(event) => syncLive(event.currentTarget)}
    onInput={(event) => syncLive(event.currentTarget)}
    onKeyDown={onKeyDown}
    onKeyUp={(event) => syncLive(event.currentTarget)}
    onFocus={(event) => event.currentTarget.select()}
    step="0.1"
    value={draft ?? value}
  />;
}

/** Free has no ratio to turn and equal sides read the same turned, so the turn button refuses both and its tooltip says so. */
function ratioCanFlip(session: { custom: boolean; width: number; height: number }, preset: CropAspectRatioPreset): boolean {
  return session.custom ? session.width !== session.height : preset !== 'free' && preset !== '1:1';
}

/** The frames on offer. 9:16 has no place of its own: it is the 16:9 frame standing up. */
const SHAPES = ['free', 'original', '1:1', '4:5', '4:3', '18:13', '3:2', '16:9'] as const satisfies readonly CropAspectRatioPreset[];
const GLYPH = 14;

/** A frame drawn in its own proportions; `turned` lays it on its side, or stands it up. */
function ShapeGlyph({ ratio, kind, turned }: { ratio: number; kind: 'free' | 'photo' | 'ratio'; turned: boolean }) {
  // The same area for every shape, so a square does not look like the biggest; a very long photo still draws as a frame.
  const side = (value: number) => Math.min(GLYPH - 1.5, Math.max(4, 10 * value));
  const w = side(Math.sqrt(ratio)), h = side(1 / Math.sqrt(ratio));
  const left = -w / 2, base = h / 2;
  return (
    <svg aria-hidden="true" className="shrink-0" fill="none" height={GLYPH} stroke="currentColor" strokeLinejoin="round" strokeWidth={1.25} viewBox={`${-GLYPH / 2} ${-GLYPH / 2} ${GLYPH} ${GLYPH}`} width={GLYPH}>
      <g style={{ transform: turned ? 'rotate(90deg)' : 'none', transition: 'transform var(--mo-move)' }}>
        <rect height={h} rx={1} strokeDasharray={kind === 'free' ? '2 1.6' : undefined} width={w} x={left} y={-h / 2} />
        {kind === 'photo' ? <path d={`M${left} ${base - 1}L${left + w * 0.36} ${base - h * 0.5}L${left + w * 0.6} ${base - h * 0.2}L${left + w * 0.74} ${base - h * 0.36}L${left + w} ${base - 1}`} strokeWidth={1} /> : null}
      </g>
    </svg>
  );
}

/** Mounted only while Ratio reads Custom, so a stale out-of-range reason cannot come back with it. */
function CustomAspectFields({ width, height, onCommit }: {
  width: number;
  height: number;
  onCommit: (patch: { width: number } | { height: number }, field: HTMLElement) => void;
}) {
  const [invalid, setInvalid] = useState({ width: false, height: false });
  const errorId = useId();
  return <>
    <CustomAspectInput
      errorId={errorId}
      invalid={invalid.width}
      label={COPY.customWidth}
      onCommit={(next, field) => onCommit({ width: next }, field)}
      onInvalidChange={next => setInvalid(current => ({ ...current, width: next }))}
      value={width}
    />
    <span aria-hidden="true" className="text-[12px] text-secondary">:</span>
    <CustomAspectInput
      errorId={errorId}
      invalid={invalid.height}
      label={COPY.customHeight}
      onCommit={(next, field) => onCommit({ height: next }, field)}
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

/**
 * The shape of the frame: every ratio drawn as itself, the button that turns it, and the two sides of a custom one.
 * `data-crop-ratio` tells useCropPreviewEntry that a choice made here leaves the focus out of the size fields.
 */
export function CropSessionOptions({ choose, restart }: {
  choose: (preset: CropAspectRatioPreset) => void;
  /** `field`: the figure that was just left, whose focus is on its way elsewhere. */
  restart: (field?: HTMLElement) => void;
}) {
  const session = useCropSession();
  const preset = useEditorStore((state) => state.toolOptions.cropAspectRatio);
  const photoWidth = useEditorStore((state) => state.document?.width ?? 3);
  const photoHeight = useEditorStore((state) => state.document?.height ?? 2);
  const canFlip = ratioCanFlip(session, preset);
  const update = (patch: Partial<typeof session>, field?: HTMLElement) => { useCropSession.setState(patch); restart(field); };
  const standing = preset === '9:16';
  const value = session.custom ? 'custom' : standing ? '16:9' : preset;
  const items = SHAPES.map((shape) => {
    const turned = shape === value && canFlip && session.flipped !== standing;
    const label = shape === 'free' ? WORDS.free : shape === 'original' ? WORDS.original : shape === '1:1' ? WORDS.squareLabel : turned ? shape.split(':').reverse().join(':') : shape;
    const name = shape === 'free' ? WORDS.freeName : shape === 'original' ? WORDS.originalName : shape === '1:1' ? WORDS.squareName
      : shape === '18:13' ? WORDS.printName(label) : undefined;
    return {
      value: shape,
      label,
      ariaLabel: name ?? label,
      tooltip: name,
      icon: <ShapeGlyph
        kind={shape === 'free' ? 'free' : shape === 'original' ? 'photo' : 'ratio'}
        ratio={shape === 'free' ? 4 / 3 : cropAspectRatioValue(shape, { width: photoWidth, height: photoHeight }) ?? 1}
        turned={turned}
      />,
    };
  });
  return <div className="flex shrink-0 items-center gap-2" data-crop-ratio="true">
    {/* The segments are as wide as their words: equal ones would not leave room for the rest of the row at 1280. */}
    <div className="shrink-0 whitespace-nowrap [&>.control-segmented]:auto-cols-auto">
      <ToggleGroup
        items={[...items, { value: 'custom', label: COPY.custom, tooltip: WORDS.customHint }]}
        label={WORDS.ratioLabel}
        onValueChange={(next) => {
          if (next === 'custom') update({ custom: true, flipped: false });
          else choose(next as CropAspectRatioPreset);
        }}
        value={value}
      />
    </div>
    {session.custom ? <CustomAspectFields height={session.height} onCommit={update} width={session.width} /> : null}
    <Tooltip content={canFlip ? WORDS.turn(cropOrientationLabel(session, preset)) : cropOrientationLabel(session, preset)} side="bottom">
      <button aria-disabled={!canFlip || undefined} aria-label={WORDS.turnLabel} className={BUTTON_ICON} onClick={() => { if (canFlip) update(session.custom ? { width: session.height, height: session.width } : { flipped: !session.flipped }); }} type="button">
        <Ratio aria-hidden="true" className="h-4 w-4" />
      </button>
    </Tooltip>
  </div>;
}
