import { useEffect, useRef, type MouseEvent, type PointerEvent, type RefObject } from 'react';

import { isScrubGesture, scrubValue } from '@/lib/shell/scrub';

export interface LabelScrubHandlers {
  readonly onClickCapture: (event: MouseEvent<HTMLElement>) => void;
  readonly onLostPointerCapture: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerCancel: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerMove: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerUp: (event: PointerEvent<HTMLElement>) => void;
}

interface LabelScrubDrag {
  readonly pointerId: number;
  readonly startX: number;
  readonly startValue: number;
  readonly startText: string;
  scrubbing: boolean;
  retire?: () => void;
}

/** Bounds a field without `min`/`max` scrubs inside; far past any canvas coordinate. */
const UNBOUNDED = 1_000_000;

function attributeNumber(text: string, fallback: number): number {
  const value = Number(text);
  return text !== '' && Number.isFinite(value) ? value : fallback;
}

/** A number field's value, also for the text-typed field that accepts arithmetic (`valueAsNumber` is NaN there). */
function fieldNumber(input: HTMLInputElement): number {
  if (input.type === 'number') return input.valueAsNumber;
  return input.value.trim() === '' ? Number.NaN : Number(input.value);
}

/** Set while a drag is changing the field, so it can wear the accent tint (`data-[scrubbing]` in NumberInput). */
const SCRUBBING_ATTRIBUTE = 'data-scrubbing';

/**
 * Types into the field the way a person does, so the field's own draft owner
 * sees an ordinary edit. React tracks the last value it rendered; the native
 * setter bypasses that tracker, so the `input` event reaches `onChange`.
 */
function typeInto(input: HTMLInputElement, text: string): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, text);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

/**
 * Drag a number field's label to change its value: Shift ×10, Alt fine,
 * Escape cancels, a plain click still focuses the field.
 *
 * It drives the field only through what a person could do to it — focus,
 * typing, Escape, leaving it — so the field's own draft owner decides what a
 * commit is. That is why it is offered only to fields that commit once when
 * they lose focus (one History step per drag): a field that commits on every
 * keystroke would write one step per pointer move, and must not opt in.
 *
 * With `onField` the handlers go on the input itself: the press focuses it as
 * ever, a drag from there scrubs, and once it has focus a drag selects text.
 */
export function useLabelScrub(inputRef: RefObject<HTMLInputElement | null>, enabled: boolean, onField = false): LabelScrubHandlers | undefined {
  const dragRef = useRef<LabelScrubDrag | null>(null);
  const suppressClickRef = useRef(false);
  useEffect(() => () => { dragRef.current?.retire?.(); dragRef.current = null; }, []);

  if (!enabled) return undefined;

  const finish = (element: HTMLElement | null, pointerId: number, cancel: boolean) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== pointerId) return;
    dragRef.current = null;
    drag.retire?.();
    if (element?.hasPointerCapture?.(pointerId)) element.releasePointerCapture(pointerId);
    const input = inputRef.current;
    input?.removeAttribute(SCRUBBING_ATTRIBUTE);
    if (!drag.scrubbing || !input) return;
    suppressClickRef.current = true;
    if (cancel) {
      typeInto(input, drag.startText);
      // The field's own Escape reverts its draft and decides where focus goes.
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    } else {
      // Leaving the field is its commit: one settlement for the whole drag.
      input.blur();
    }
  };

  return {
    onClickCapture: (event) => {
      // The click that ends a drag would focus the field again through the label.
      if (!suppressClickRef.current) return;
      suppressClickRef.current = false;
      event.preventDefault();
    },
    onLostPointerCapture: (event) => finish(event.currentTarget, event.pointerId, false),
    onPointerCancel: (event) => finish(event.currentTarget, event.pointerId, true),
    onPointerDown: (event) => {
      const input = inputRef.current;
      suppressClickRef.current = false;
      if (event.button !== 0 || dragRef.current || !input || input.disabled || input.readOnly) return;
      const startValue = fieldNumber(input);
      if (!Number.isFinite(startValue)) return;
      if (onField) {
        // A finger on the field scrolls the panel or places the caret.
        if (event.pointerType === 'touch' || input.ownerDocument.activeElement === input) return;
      } else {
        // Keeps the press from selecting the label text; the click still reaches the label.
        event.preventDefault();
      }
      event.currentTarget.setPointerCapture?.(event.pointerId);
      dragRef.current = { pointerId: event.pointerId, startX: event.clientX, startValue, startText: input.value, scrubbing: false };
    },
    onPointerMove: (event) => {
      const drag = dragRef.current;
      const input = inputRef.current;
      if (!drag || drag.pointerId !== event.pointerId || !input) return;
      const deltaX = event.clientX - drag.startX;
      if (!drag.scrubbing) {
        if (!isScrubGesture(deltaX, 0)) return;
        drag.scrubbing = true;
        input.setAttribute(SCRUBBING_ATTRIBUTE, '');
        if (globalThis.document.activeElement !== input) input.focus({ preventScroll: true });
        const element = event.currentTarget;
        const pointerId = event.pointerId;
        const keydown = (key: KeyboardEvent) => {
          if (key.key !== 'Escape' || dragRef.current !== drag) return;
          key.preventDefault();
          key.stopImmediatePropagation();
          finish(element, pointerId, true);
        };
        window.addEventListener('keydown', keydown, true);
        drag.retire = () => {
          window.removeEventListener('keydown', keydown, true);
          input.removeAttribute(SCRUBBING_ATTRIBUTE);
        };
      }
      const step = attributeNumber(input.step, 1);
      const next = scrubValue(drag.startValue, deltaX, {
        step: step > 0 ? step : 1,
        min: attributeNumber(input.min, -UNBOUNDED),
        max: attributeNumber(input.max, UNBOUNDED),
      }, { shift: event.shiftKey, alt: event.altKey });
      const text = String(next);
      if (input.value !== text) typeInto(input, text);
    },
    onPointerUp: (event) => finish(event.currentTarget, event.pointerId, false),
  };
}
