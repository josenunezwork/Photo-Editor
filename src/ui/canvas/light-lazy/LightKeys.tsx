import type { KeyboardEvent } from 'react';

import type { AddedLightLamp } from '@/model/AddedLight';

import { ADD_LIGHT_COPY as COPY } from './addLightCopy';

const ARROWS: Readonly<Record<string, readonly [number, number]>> = { ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1] };

/**
 * The lights for the keyboard and for screen readers. An open window keeps the focus inside, so they stand in it unseen,
 * and the pin on the photo shows which light the arrow keys move.
 */
export function LightKeys({ lamps, disabled, keyedLampId, keys, onKeyLamp, onMoveLamp, onSelectLamp }: Readonly<{
  lamps: readonly AddedLightLamp[];
  disabled: boolean;
  keyedLampId: string | null;
  /** The button of each light, by its id, so a press on a pin can hand the focus over. */
  keys: { readonly current: Map<string, HTMLButtonElement> };
  onKeyLamp: (id: string | null) => void;
  onMoveLamp: (id: string, x: number, y: number) => void;
  onSelectLamp: (id: string) => void;
}>) {
  const press = (event: KeyboardEvent, lamp: AddedLightLamp) => {
    const way = ARROWS[event.key];
    if (!way || disabled || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const step = event.shiftKey ? 0.05 : 0.01;
    onKeyLamp(lamp.id);
    onMoveLamp(lamp.id, lamp.x + way[0] * step, lamp.y + way[1] * step);
  };
  const keyed = lamps.find(({ id }) => id === keyedLampId);
  return (
    <div aria-label={COPY.canvasRegion} className="sr-only" role="group">
      {lamps.map((lamp, index) => (
        <button
          aria-disabled={disabled || undefined}
          aria-label={COPY.lampKeyAria(index, lamps.length)}
          key={lamp.id}
          onBlur={() => onKeyLamp(null)}
          onFocus={(event) => {
            onSelectLamp(lamp.id);
            if (event.currentTarget.matches(':focus-visible')) onKeyLamp(lamp.id);
          }}
          onKeyDown={(event) => press(event, lamp)}
          ref={(button) => {
            if (button) keys.current.set(lamp.id, button);
            else keys.current.delete(lamp.id);
          }}
          type="button"
        />
      ))}
      <span role="status">{keyed ? COPY.lampPlace(Math.round(keyed.x * 100), Math.round(keyed.y * 100)) : ''}</span>
    </div>
  );
}
