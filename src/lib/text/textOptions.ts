export const TEXT_FONT_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'Inter, system-ui, sans-serif', label: 'Sans (Inter)' },
  { value: 'Georgia, "Times New Roman", serif', label: 'Serif' },
  { value: '"JetBrains Mono", ui-monospace, monospace', label: 'Mono' },
  { value: 'Impact, "Arial Black", sans-serif', label: 'Display' },
  { value: '"Arial Narrow", "Avenir Next Condensed", "Roboto Condensed", sans-serif', label: 'Condensed' },
  { value: '"Bradley Hand", "Segoe Print", Noteworthy, "Comic Sans MS", cursive', label: 'Handwriting' },
];

export const DEFAULT_TEXT_FONT_FAMILY = TEXT_FONT_OPTIONS[0]?.value ?? 'Inter, system-ui, sans-serif';

export function textFontLabel(fontFamily: string): string {
  const knownOption = TEXT_FONT_OPTIONS.find((option) => option.value === fontFamily);

  if (knownOption) {
    return knownOption.label;
  }

  return fontFamily.split(',')[0]?.trim().replace(/^["']|["']$/g, '') || 'Custom font';
}
