/**
 * One character as a search compares it: lower case, without accents, every kind of space as a plain space. macOS
 * stores file names with separate accent characters and puts narrow no-break spaces in screenshot names, neither of
 * which a person types.
 */
export function foldSearchCharacter(char: string): string {
  return char.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s/g, ' ');
}

/** `text` as a search compares it. Lengths may change; a caller that highlights the original needs its own index map. */
export function foldSearchText(text: string): string {
  return /^[ -~]*$/.test(text) ? text.toLowerCase() : foldSearchCharacter(text);
}
