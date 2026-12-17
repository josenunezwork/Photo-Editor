export const COLOR_ENTRY_COPY = {
  invalid: 'Enter a complete, finite number to keep this color edit.',
  retired: 'The color edit ended because its target or workspace changed. Earlier previews will not be restored.',
  unconfirmed: 'The color change could not be confirmed. Review the current color before editing again.',
  clamped: (name: string, maximum: number, value: number) => name + ' is 0–' + String(maximum) + '; set to ' + String(value) + '.',
} as const;

export const COLOR_ENTRY_CHANNEL_NAMES = {
  r: 'Red', g: 'Green', b: 'Blue', h: 'Hue', s: 'Saturation', v: 'Value',
} as const;
