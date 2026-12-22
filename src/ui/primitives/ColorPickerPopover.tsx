import { useCallback, useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';

import { clsx } from 'clsx';

import { isPartialColorText, parseColorText } from '@/lib/color/colorText';
import type { ColorValueFormat } from '@/lib/color/hsl';
import { eyeDropperSupported, pickScreenColor } from '@/lib/platform/eyeDropper';
import { publishBridgedRecentColor, readBridgedPalette, readBridgedRecentColors } from '@/lib/recent/recentColors';

import { ColorChannelInputs } from './ColorChannelInputs';
import { ColorPickerSwatches, type PickerSwatchColor } from './ColorPickerSwatches';
import { ToggleGroup } from './ToggleGroup';
import { Tooltip } from './Tooltip';
import { useBrandKitColors } from './useBrandKitColors';

/** HSV with hue in degrees [0, 360), saturation and value in [0, 1], alpha in [0, 1]. */
export interface Hsva {
  h: number;
  s: number;
  v: number;
  a: number;
}

const HEX_RE = /^#?([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/**
 * Normalises `#abc`, `abc`, `#aabbcc` (and the 4/8-digit alpha forms when `alpha`) to lowercase `#rrggbb` or
 * `#rrggbbaa`. Returns null for anything else. Without `alpha`, an alpha suffix is refused rather than dropped.
 */
export function normalizeHex(input: string, alpha = false): string | null {
  const match = HEX_RE.exec(input.trim());
  if (!match) return null;
  let digits = match[1].toLowerCase();
  if (digits.length === 3 || digits.length === 4) digits = [...digits].map((d) => d + d).join('');
  if (digits.length === 8 && !alpha) return null;
  if (alpha && digits.length === 6) digits += 'ff';
  return `#${digits}`;
}

export function hexToHsva(hex: string): Hsva {
  const norm = normalizeHex(hex, true) ?? '#000000ff';
  const r = parseInt(norm.slice(1, 3), 16) / 255;
  const g = parseInt(norm.slice(3, 5), 16) / 255;
  const b = parseInt(norm.slice(5, 7), 16) / 255;
  const a = parseInt(norm.slice(7, 9), 16) / 255;
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max === 0 ? 0 : d / max, v: max, a };
}

const byte = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 255).toString(16).padStart(2, '0');

export function hsvaToHex({ a, h, s, v }: Hsva, alpha = false): string {
  const hue = ((h % 360) + 360) % 360;
  const c = v * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = v - c;
  const [r, g, b] = hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x] : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
  return `#${byte(r + m)}${byte(g + m)}${byte(b + m)}${alpha ? byte(a) : ''}`;
}

/** One row of the panel's swatches. */
const RECENT_LIMIT = 9;

/** The newest shared recent colours (the Color panel's Recent list), as many as fit one row. */
export function recentPickerColors(): readonly string[] {
  return readBridgedRecentColors().slice(0, RECENT_LIMIT);
}

/** Adds a settled pick to the shared recent colours. The list holds opaque colours, so an opacity is dropped. */
export function rememberPickerColor(hex: string): void {
  const full = normalizeHex(hex, true);
  if (full) publishBridgedRecentColor(full.slice(0, 7));
}

/** Kept while the tab is open, so every picker opens in the format last used. */
let lastFormat: ColorValueFormat = 'hex';

const FORMAT_ITEMS: ReadonlyArray<{ label: string; value: ColorValueFormat }> = [
  { label: 'Hex', value: 'hex' },
  { label: 'RGB', value: 'rgb' },
  { label: 'HSL', value: 'hsl' },
  { label: 'Lab', value: 'lab' },
];

export const colorPickerCopy = {
  square: 'Saturation and brightness',
  squareValue: (s: number, v: number) => `Saturation ${Math.round(s * 100)}%, brightness ${Math.round(v * 100)}%`,
  hue: 'Hue',
  hueValue: (h: number) => `${Math.round(h)}°`,
  alpha: 'Opacity',
  alphaValue: (a: number) => `${Math.round(a * 100)}%`,
  format: 'Color format',
  hex: 'Hex',
  hexInvalid: 'Type a color such as #3366cc, rgb(51 102 153) or tomato.',
  brandKits: 'Brand kits',
  palette: 'Palette',
  recent: 'Recent',
  eyedropper: 'Pick color from screen',
  goBack: (hex: string) => `Go back to ${hex}`,
  goBackSame: 'The color you started with',
} as const;

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

interface StripKeys {
  value: number;
  min: number;
  max: number;
  step: number;
  bigStep: number;
}

/** Arrow/Page/Home/End handling shared by the strips. Returns the new value or null when the key is not ours. */
function stripKey(event: KeyboardEvent, { bigStep, max, min, step, value }: StripKeys): number | null {
  const s = event.shiftKey ? bigStep : step;
  switch (event.key) {
    case 'ArrowRight':
    case 'ArrowUp':
      return Math.min(max, value + s);
    case 'ArrowLeft':
    case 'ArrowDown':
      return Math.max(min, value - s);
    case 'PageUp':
      return Math.min(max, value + bigStep);
    case 'PageDown':
      return Math.max(min, value - bigStep);
    case 'Home':
      return min;
    case 'End':
      return max;
    default:
      return null;
  }
}

/** Pointer drag over an element: reports the pointer as fractions of its box, on down and on every move. */
function usePointerFraction(onFraction: (x: number, y: number) => void) {
  const report = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    onFraction(clamp01((event.clientX - box.left) / (box.width || 1)), clamp01((event.clientY - box.top) / (box.height || 1)));
  }, [onFraction]);
  return {
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      event.currentTarget.setPointerCapture?.(event.pointerId);
      event.currentTarget.focus();
      report(event);
    },
    onPointerMove: (event: ReactPointerEvent<HTMLElement>) => {
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) report(event);
    },
  };
}

// A round handle: a white ring for dark colours, with a thin dark ring outside and inside it for light ones.
const THUMB_CLASS = 'pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white [box-shadow:0_0_0_1px_rgba(0,0,0,0.45),inset_0_0_0_1px_rgba(0,0,0,0.3),0_1px_3px_rgba(0,0,0,0.35)]';
const STRIP_CLASS = 'focus-ring relative h-3 w-full cursor-ew-resize touch-none rounded-full';

interface ColorPickerPanelProps {
  /** `#rrggbb`, or `#rrggbbaa` when `alpha`. */
  value: string;
  onChange: (value: string) => void;
  /** Enter in a value field with nothing left to apply: the host closes. */
  onDone?: () => void;
  /** Show the opacity strip and emit `#rrggbbaa`. */
  alpha?: boolean;
  /** `value` is only one of several colors, so picking that same one is still a change. */
  mixed?: boolean;
  /** Notifies a popover host while the screen eyedropper is active so focus loss does not dismiss it. */
  onEyedroppingChange?: (active: boolean) => void;
}

/**
 * The app's own colour picker (dialog-language.md "Controls" → Colour): a saturation/brightness square, a hue strip,
 * an optional opacity strip, the value as hex, RGB, HSL or Lab, and the recent, saved
 * and brand kit colours. ColorSwatch puts it in a popover. Every part
 * is reachable by keyboard: the square and strips are sliders (arrows, Shift for 10x, Page, Home, End).
 */
export function ColorPickerPanel({ alpha = false, mixed = false, onChange, onDone, onEyedroppingChange, value }: ColorPickerPanelProps) {
  // The panel keeps its own HSV so hue and saturation survive at black/grey, where hex cannot carry them.
  const [hsva, setHsva] = useState<Hsva>(() => hexToHsva(value));
  const lastEmitted = useRef(normalizeHex(value, alpha));
  const unpickedOverMixed = useRef(mixed);
  const [hexDraft, setHexDraft] = useState<string | null>(null);
  // Set by Enter on a draft that is not a colour yet; the next keystroke clears it.
  const [hexTried, setHexTried] = useState(false);
  const pointerDownOnHex = useRef(false);
  const [format, setFormat] = useState(lastFormat);
  // Read once: a list that reordered under the pointer while picking would move the swatches about.
  const [shared] = useState(() => ({ palette: readBridgedPalette().map((hex) => ({ hex })), recent: recentPickerColors().map((hex) => ({ hex })) }));
  const brandColors = useBrandKitColors();
  const rows: ReadonlyArray<{ colors: readonly PickerSwatchColor[]; label: string; name: string }> = [
    { colors: shared.recent, label: colorPickerCopy.recent, name: 'recent' },
    { colors: shared.palette, label: colorPickerCopy.palette, name: 'palette' },
    // Last, because it arrives a moment after the rest and must not push them down.
    { colors: brandColors.map(({ hex, kit }) => ({ hex, source: kit })), label: colorPickerCopy.brandKits, name: 'brand-kits' },
  ];
  // The popover mounts the panel on each open, so this is the color the person started from.
  const [startedWith] = useState(() => hsvaToHex(hexToHsva(value), alpha));

  useEffect(() => {
    const norm = normalizeHex(value, alpha);
    if (norm && norm !== lastEmitted.current) {
      lastEmitted.current = norm;
      setHsva(hexToHsva(norm));
    }
  }, [alpha, value]);

  const commit = useCallback((next: Hsva) => {
    setHsva(next);
    const hex = hsvaToHex(next, alpha);
    if (hex !== lastEmitted.current || unpickedOverMixed.current) {
      lastEmitted.current = hex;
      unpickedOverMixed.current = false;
      onChange(hex);
    }
  }, [alpha, onChange]);

  const hsvaRef = useRef(hsva);
  hsvaRef.current = hsva;
  const squarePointer = usePointerFraction(useCallback((x, y) => commit({ ...hsvaRef.current, s: x, v: 1 - y }), [commit]));
  const huePointer = usePointerFraction(useCallback((x) => commit({ ...hsvaRef.current, h: Math.min(359.999, x * 360) }), [commit]));
  const alphaPointer = usePointerFraction(useCallback((x) => commit({ ...hsvaRef.current, a: x }), [commit]));

  const onSquareKey = (event: KeyboardEvent) => {
    const step = event.shiftKey ? 0.1 : 0.01;
    const { s, v } = hsva;
    const next = event.key === 'ArrowLeft' ? { s: clamp01(s - step), v }
      : event.key === 'ArrowRight' ? { s: clamp01(s + step), v }
      : event.key === 'ArrowUp' ? { s, v: clamp01(v + step) }
      : event.key === 'ArrowDown' ? { s, v: clamp01(v - step) }
      : event.key === 'PageUp' ? { s, v: clamp01(v + 0.1) }
      : event.key === 'PageDown' ? { s, v: clamp01(v - 0.1) }
      : event.key === 'Home' ? { s: 0, v }
      : event.key === 'End' ? { s: 1, v }
      : null;
    if (!next) return;
    event.preventDefault();
    commit({ ...hsva, ...next });
  };
  const onHueKey = (event: KeyboardEvent) => {
    const next = stripKey(event, { value: hsva.h, min: 0, max: 359, step: 1, bigStep: 10 });
    if (next === null) return;
    event.preventDefault();
    commit({ ...hsva, h: next });
  };
  const onAlphaKey = (event: KeyboardEvent) => {
    const next = stripKey(event, { value: Math.round(hsva.a * 100), min: 0, max: 100, step: 1, bigStep: 10 });
    if (next === null) return;
    event.preventDefault();
    commit({ ...hsva, a: next / 100 });
  };

  /** Applies a hex or CSS colour from outside the sliders (paste, eyedropper). A colour without alpha keeps the current opacity. */
  const applyHex = (text: string): boolean => {
    const norm = parseColorText(text, { alpha }) ?? parseColorText(text);
    if (!norm) return false;
    const next = hexToHsva(norm);
    const hasAlpha = alpha && norm.length === 9 && (parseColorText(text, { alpha: false }) === null || /\w+a\s*\(|\//i.test(text));
    const withAlpha = alpha ? { ...next, a: hasAlpha ? next.a : hsva.a } : { ...next, a: 1 };
    commit(withAlpha.s === 0 ? { ...withAlpha, h: hsva.h } : withAlpha);
    revertHexDraft();
    return true;
  };
  const onPaste = (event: ClipboardEvent) => {
    if (applyHex(event.clipboardData.getData('text'))) event.preventDefault();
  };
  const [eyedropperAvailable] = useState(() => eyeDropperSupported());
  const [eyedropping, setEyedropping] = useState(false);
  const onEyedroppingChangeRef = useRef(onEyedroppingChange);
  onEyedroppingChangeRef.current = onEyedroppingChange;
  useEffect(() => () => { onEyedroppingChangeRef.current?.(false); }, []);
  const runEyedropper = async () => {
    if (eyedropping) return;
    setEyedropping(true);
    onEyedroppingChangeRef.current?.(true);
    try {
      const picked = await pickScreenColor();
      if (picked) applyHex(picked);
    } catch {
      // Esc or click-away is the user dismissing it; nothing to apply.
    } finally {
      setEyedropping(false);
      onEyedroppingChangeRef.current?.(false);
    }
  };

  const opaqueHex = hsvaToHex({ ...hsva, a: 1 });
  const pureHue = hsvaToHex({ h: hsva.h, s: 1, v: 1, a: 1 });
  const shownHex = hsvaToHex(hsva, alpha);
  const changed = shownHex !== startedWith;
  const goBackLabel = changed ? colorPickerCopy.goBack(startedWith) : colorPickerCopy.goBackSame;
  const halfStyle = (hex: string) => ({ backgroundColor: hex.slice(0, 7), opacity: alpha ? parseInt(hex.slice(7, 9), 16) / 255 : 1 });
  // A half-typed hex or rgb() is not an error: only an impossible character, or Enter on an unfinished one, is.
  const draftValid = hexDraft === null || parseColorText(hexDraft, { alpha }) !== null
    || (!hexTried && isPartialColorText(hexDraft, alpha));
  const revertHexDraft = () => {
    setHexDraft(null);
    setHexTried(false);
  };
  /** Commits a valid draft; an invalid one is kept and flagged after Enter, and reverted on blur. */
  const commitHexDraft = (onInvalid: 'flag' | 'revert') => {
    if (hexDraft === null) return;
    const norm = parseColorText(hexDraft, { alpha });
    if (norm) {
      const next = hexToHsva(norm);
      // A typed grey keeps the hue the user had, so the square does not jump to red.
      commit(next.s === 0 ? { ...next, h: hsva.h } : next);
      revertHexDraft();
    } else if (onInvalid === 'flag') setHexTried(true);
    else revertHexDraft();
  };

  return (
    <div className="flex w-[232px] flex-col gap-3" data-color-picker="" onPaste={onPaste}>
      <div
        aria-label={colorPickerCopy.square}
        aria-valuemax={100}
        aria-valuemin={0}
        aria-valuenow={Math.round(hsva.s * 100)}
        aria-valuetext={colorPickerCopy.squareValue(hsva.s, hsva.v)}
        className="focus-ring relative h-[148px] w-full cursor-crosshair touch-none rounded-floating shadow-[inset_0_0_0_1px_var(--hairline)]"
        data-color-picker-square=""
        onKeyDown={onSquareKey}
        role="slider"
        style={{ backgroundColor: pureHue, backgroundImage: 'linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, transparent)' }}
        tabIndex={0}
        {...squarePointer}
      >
        <span className={THUMB_CLASS} data-color-picker-thumb="" style={{ left: `${hsva.s * 100}%`, top: `${(1 - hsva.v) * 100}%`, backgroundColor: opaqueHex }} />
      </div>
      <div className="flex items-center gap-3">
        {/* Before | now: the left half is where the person started, and puts it back. */}
        <div className="checkerboard relative flex h-7 w-12 shrink-0 overflow-hidden rounded shadow-[inset_0_0_0_1px_var(--hairline)]">
          <Tooltip content={goBackLabel} side="top">
            <button
              aria-disabled={changed ? undefined : 'true'}
              aria-label={goBackLabel}
              className="focus-ring-overlay relative h-full w-6 rounded-l outline-none aria-disabled:cursor-default"
              data-color-picker-before=""
              onClick={() => {
                if (!changed) return;
                commit(hexToHsva(startedWith));
                revertHexDraft();
              }}
              type="button"
            >
              <span aria-hidden="true" className="block h-full w-full rounded-l" style={halfStyle(startedWith)} />
            </button>
          </Tooltip>
          <span aria-hidden="true" className="h-full w-6" data-color-picker-now="" style={halfStyle(shownHex)} />
        </div>
        {eyedropperAvailable ? (
          <Tooltip content={colorPickerCopy.eyedropper} side="top">
            <button
              aria-label={colorPickerCopy.eyedropper}
              className="btn btn-ghost focus-ring mo-press grid h-7 w-7 shrink-0 place-items-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary"
              data-color-picker-eyedropper=""
              aria-disabled={eyedropping ? 'true' : undefined}
              onClick={() => void runEyedropper()}
              type="button"
            >
              <svg aria-hidden="true" fill="none" height="14" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5 * 16 / 14} viewBox="0 0 16 16" width="14"><path d="M8.1 5.4L3 10.5V13H5.5L10.6 7.9M3 13L2.25 13.75M7.25 4.5L11.5 8.75" /><path d="M9.5 4.5L11.2 2.6a1.8 1.8 0 0 1 2.2 2.2L11.5 6.5Z" fill="currentColor" /></svg>
            </button>
          </Tooltip>
        ) : null}
        <div className="flex min-w-0 flex-1 flex-col gap-2.5">
          <div
            aria-label={colorPickerCopy.hue}
            aria-orientation="horizontal"
            aria-valuemax={359}
            aria-valuemin={0}
            aria-valuenow={Math.round(hsva.h)}
            aria-valuetext={colorPickerCopy.hueValue(hsva.h)}
            className={STRIP_CLASS}
            data-color-picker-hue=""
            onKeyDown={onHueKey}
            role="slider"
            style={{ background: 'linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)' }}
            tabIndex={0}
            {...huePointer}
          >
            <span className={clsx(THUMB_CLASS, 'top-1/2')} style={{ left: `${(hsva.h / 360) * 100}%`, backgroundColor: pureHue }} />
          </div>
          {alpha ? (
            <div
              aria-label={colorPickerCopy.alpha}
              aria-orientation="horizontal"
              aria-valuemax={100}
              aria-valuemin={0}
              aria-valuenow={Math.round(hsva.a * 100)}
              aria-valuetext={colorPickerCopy.alphaValue(hsva.a)}
              className={clsx(STRIP_CLASS, 'checkerboard')}
              data-color-picker-alpha=""
              onKeyDown={onAlphaKey}
              role="slider"
              // A finer checker than the canvas one, so a 12px strip still reads as transparency.
              style={{ backgroundSize: '8px 8px', backgroundPosition: '0 0, 0 4px, 4px -4px, -4px 0' }}
              tabIndex={0}
              {...alphaPointer}
            >
              <span aria-hidden="true" className="absolute inset-0 rounded-full" style={{ background: `linear-gradient(to right, transparent, ${opaqueHex})` }} />
              <span className={clsx(THUMB_CLASS, 'top-1/2')} style={{ left: `${hsva.a * 100}%`, backgroundColor: opaqueHex }} />
            </div>
          ) : null}
        </div>
      </div>
      <div className="grid gap-2">
        <ToggleGroup
          items={[...FORMAT_ITEMS]}
          label={colorPickerCopy.format}
          onValueChange={(next) => {
            lastFormat = next as ColorValueFormat;
            setFormat(lastFormat);
          }}
          value={format}
        />
        {format !== 'hex' ? (
          <ColorChannelInputs color={hsva} format={format} key={format} onChange={(next) => commit({ ...next, a: hsva.a })} onDone={onDone} />
        ) : <input
          aria-label={colorPickerCopy.hex}
          aria-invalid={draftValid ? undefined : 'true'}
          autoComplete="off"
          className={clsx(
            'focus-ring-within numeric h-7 w-full min-w-0 rounded bg-control-fill px-2 font-mono text-[12px] uppercase text-primary outline-none transition-colors duration-150 ease-pro hover:bg-control-fill-hover',
            !draftValid && 'ring-1 ring-inset ring-danger',
          )}
          data-color-picker-hex=""
          // draftInput.ts DRAFT_ACTIVE_ATTRIBUTE: tells ColorSwatch's popover that Escape belongs to this draft.
          data-draft-active={hexDraft !== null ? 'true' : undefined}
          maxLength={64}
          onBlur={() => {
            pointerDownOnHex.current = false;
            commitHexDraft('revert');
          }}
          onChange={(event) => {
            setHexDraft(event.target.value);
            setHexTried(false);
          }}
          onFocus={(event) => {
            // Keyboard/Tab focus selects the full #rrggbb so typing replaces it in one keystroke.
            if (!pointerDownOnHex.current) event.currentTarget.select();
            pointerDownOnHex.current = false;
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              if (hexDraft === null) onDone?.();
              else commitHexDraft('flag');
            } else if (event.key === 'Escape' && hexDraft !== null) {
              // The popover leaves this Escape alone (escapeBelongsToActiveDraft); the next one closes it.
              revertHexDraft();
            }
          }}
          onPointerDown={(event) => {
            if (document.activeElement !== event.currentTarget) pointerDownOnHex.current = true;
          }}
          spellCheck={false}
          type="text"
          value={hexDraft ?? shownHex}
        />}
        {draftValid ? null : <p className="text-[11px] text-ai-error-raised" role="alert">{colorPickerCopy.hexInvalid}</p>}
      </div>
      {rows.map((row) => (
        <ColorPickerSwatches
          {...row}
          current={opaqueHex}
          key={row.name}
          onPick={(hex) => {
            const next = hexToHsva(hex);
            commit({ ...next, h: next.s === 0 ? hsva.h : next.h, a: hsva.a });
          }}
        />
      ))}
    </div>
  );
}
