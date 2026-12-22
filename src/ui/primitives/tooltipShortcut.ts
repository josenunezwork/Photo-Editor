const NAMED_KEY = 'Enter|Escape|Esc|Space|Tab|Delete|Backspace|Home|End|F\\d{1,2}|[←→↑↓]';
const CHORD = `(?:(?:(?:Cmd|Ctrl|Alt|Option|Shift)\\+)+|[⌃⌥⇧⌘]+)(?:${NAMED_KEY}|[^\\s()])`;
const trailingKeys = (key: string) => new RegExp(`^(.*\\S) \\(((?:${key})(?:(?: or | / )(?:${key}))*)\\)$`, 's');
const PLAIN = trailingKeys(`${CHORD}|${NAMED_KEY}`);
const WITH_LETTERS = trailingKeys(`${CHORD}|${NAMED_KEY}|[A-Z\\\\]`);

/**
 * Splits "Undo (Cmd+Z)" into its words and its key, so a hint written as text gets the same chip as the `shortcut`
 * prop. A bare letter counts only when the caller says so: many tooltips end in a name a person typed, and "Delete
 * layer Shirt (M)" names no key.
 */
export function splitTooltipShortcut(text: string, letters = false): { text: string; shortcut: string } | null {
  const match = (letters ? WITH_LETTERS : PLAIN).exec(text);
  return match ? { text: match[1], shortcut: match[2] } : null;
}
