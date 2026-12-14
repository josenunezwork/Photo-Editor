import { ChoiceControl, type ChoiceControlProps } from './Checkbox';

/**
 * A boolean that applies at once (Preferences): a native checkbox with `role="switch"`, drawn by the control
 * baseline as a 30x18 track with a 14px knob. Forms and `event.target.checked` work as for a checkbox; assistive tech
 * announces on/off.
 */
export function Switch(props: ChoiceControlProps) {
  return <ChoiceControl {...props} role="switch" type="checkbox" />;
}
