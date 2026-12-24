import { useRef } from 'react';

import { rememberPickerColor } from './ColorPickerPopover';
import { escapeBelongsToActiveDraft } from './draftInput';

interface ColorPickVisitOptions {
  /** The color as the host shows it now. */
  value: string;
  /** `value` stands for several different colors, so picking counts even when it is that one. */
  mixed?: boolean;
  onChange: (value: string) => void;
  /** Escape with nothing confirmed: put back the starting color. Without it that color goes through `onChange`. */
  onCancel?: () => void;
  /** The visit ended with a changed color that stays. */
  onClose?: (value: string) => void;
}

/**
 * What one visit to the color picker decides, for every popover that holds a `ColorPickerPanel`. A color that was only
 * tried (dragged, clicked, typed without Enter) goes back on Escape and stays on any other close. Enter on a typed value
 * is a yes: Escape then goes back no further than that color.
 */
export function useColorPickVisit({ mixed = false, onCancel, onChange, onClose, value }: ColorPickVisitOptions) {
  const openedWith = useRef(value);
  const latest = useRef(value);
  const eyedropping = useRef(false);
  const cancelled = useRef(false);
  // Over mixed colors a pick counts even when it is the first of them.
  const pickedOverMixed = useRef(false);
  /** The color last confirmed with Enter in this visit, and whether another was tried after it. */
  const confirmed = useRef<string | null>(null);
  const triedSince = useRef(false);
  latest.current = value;

  /** Radix closes the popover right after this. */
  const cancelPick = () => {
    if (confirmed.current !== null) {
      // Not a cancel: the close that follows settles the confirmed color, before React has rendered it back into `value`.
      if (triedSince.current) {
        onChange(confirmed.current);
        latest.current = confirmed.current;
      }
      return;
    }
    cancelled.current = true;
    if (onCancel) onCancel();
    else if (latest.current !== openedWith.current) onChange(openedWith.current);
  };
  // OS screen picking blurs the window; the popover stays open until the eyedropper settles.
  const stayWhileEyedropping = (event: Event) => { if (eyedropping.current) event.preventDefault(); };

  return {
    begin: () => {
      openedWith.current = value;
      cancelled.current = false;
      pickedOverMixed.current = false;
      confirmed.current = null;
      triedSince.current = false;
    },
    end: () => {
      eyedropping.current = false;
      if (cancelled.current || (latest.current === openedWith.current && !pickedOverMixed.current)) return;
      // Only a color the person actually picked joins the recent row. onClose runs first, so callers with an owned
      // recent-color workflow commit once cleanly.
      onClose?.(latest.current);
      rememberPickerColor(latest.current);
    },
    contentProps: {
      // The first Escape reverts a half-typed value; the next one closes the picker and drops a color that was only tried.
      onEscapeKeyDown: (event: KeyboardEvent) => {
        if (eyedropping.current || escapeBelongsToActiveDraft(event.target)) event.preventDefault();
        else cancelPick();
      },
      onFocusOutside: stayWhileEyedropping,
      onInteractOutside: stayWhileEyedropping,
    },
    panelProps: {
      onChange: (next: string) => { pickedOverMixed.current ||= mixed; triedSince.current = true; onChange(next); },
      onConfirm: (hex: string) => { confirmed.current = hex; triedSince.current = false; },
      onEyedroppingChange: (active: boolean) => { eyedropping.current = active; },
    },
  };
}
