const MAX_LENGTH = 40;

/** What a caption's layer is called: its own first words, so a stack of captions can be told apart. Empty when it has none. */
export function textLayerNameFromContent(content: string): string {
  const words = content.replace(/\s+/gu, ' ').trim();
  const letters = Array.from(words);
  if (letters.length <= MAX_LENGTH) return words;
  const cut = letters.slice(0, MAX_LENGTH - 1).join('');
  const space = cut.lastIndexOf(' ');
  return (space > MAX_LENGTH / 2 ? cut.slice(0, space) : cut) + '…';
}

/** A layer still named by its words follows them; a name the person gave it stays. */
export function textLayerNameAfterEdit(name: string, before: string, after: string): string {
  return (name === textLayerNameFromContent(before) && textLayerNameFromContent(after)) || name;
}
