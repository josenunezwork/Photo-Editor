import { clsx } from 'clsx';

import { ChoiceControl, type ChoiceControlProps } from './Checkbox';

/** Off is an empty outline with a small grey knob, as an unticked box is; a filled grey track read as half on. */
const SWITCH_OFF_CLASS = '[&:not(:checked)]:bg-control-fill [&:not(:checked)]:hover:bg-control-fill-hover [&:not(:checked)]:[box-shadow:inset_0_0_0_1.5px_var(--control-edge)] '
  + '[&:not(:checked)]:before:scale-[.72] [&:not(:checked)]:before:bg-[var(--text-secondary)] [&:not(:checked)]:before:[box-shadow:none]';

/**
 * A boolean that applies at once (Preferences): a native checkbox with `role="switch"`, drawn by the control
 * baseline as a 30x18 track with a 14px knob. Forms and `event.target.checked` work as for a checkbox; assistive tech
 * announces on/off.
 */
export function Switch(props: ChoiceControlProps) {
  return <ChoiceControl {...props} inputClassName={SWITCH_OFF_CLASS} role="switch" type="checkbox" />;
}

/**
 * The Switch's paint alone (30x18, 14px knob), for a `<button role="switch">` that cannot be a checkbox. The button owns
 * the state, the name, the ring (`focus-ring rounded-full`) and the disabled dimming.
 */
export function SwitchFace({ on }: { readonly on: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={clsx('block h-[18px] w-[30px] shrink-0 rounded-full p-0.5 transition-colors duration-150 ease-pro', on ? 'bg-accent' : 'bg-control-fill [box-shadow:inset_0_0_0_1.5px_var(--control-edge)]')}
      data-switch-face={on ? 'on' : 'off'}
    >
      <span className={clsx('block h-3.5 w-3.5 rounded-full transition-transform duration-[var(--motion-base)] ease-pro motion-reduce:transition-none', on ? 'translate-x-3 bg-on-accent [box-shadow:var(--thumb-shadow)]' : 'translate-x-0 scale-[.72] bg-[var(--text-secondary)]')} />
    </span>
  );
}
