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

interface KeyCap { text: string; cap: boolean }

/** The keys of "⇧⌘N", "Ctrl+Shift+N" or "Enter or Esc", one cap each, with the words between chords left bare. */
export function keyCaps(keys: string): KeyCap[] {
  return keys.split(/( or | \/ )/).flatMap((chord, index): KeyCap[] => {
    if (index % 2 === 1) return [{ text: chord, cap: false }];
    const [, glyphs, key] = /^([⌃⌥⇧⌘]*)(.*)$/s.exec(chord)!;
    return [...glyphs, ...key.split(/\+(?!$)/)].filter(Boolean).map((text) => ({ text, cap: true }));
  });
}

/** Characters that fit the widest bubble; a longer clause gives up what follows its last comma. */
const ONE_LINE = 72;

/** "Drag around an area; Space moves the outline." is "Drag around an area" in a tooltip: the status bar has the rest. */
export function firstClause(hint: string): string {
  const clause = hint.split(/; |\. /, 1)[0].replace(/(, Esc cancels)?\.?$/, '');
  return clause.length > ONE_LINE ? clause.replace(/, [^,]*$/, '') : clause;
}
