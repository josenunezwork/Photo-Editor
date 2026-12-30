/** What only a slip in a program writes into words for a person: a value that is not there, or a thing put in as it is. */
const SLIP = /\b(?:undefined|NaN)\b|\[object \w+\]/u;

/** Three lines or more with the same number of cells. */
export function isTable(text: string): boolean {
  const lines = text.trim().split(/\r?\n/u);
  return lines.length > 2 && [',', ';', '\t'].some((mark) => { const cells = lines[0]!.split(mark).length; return cells > 1 && lines.every((line) => line.split(mark).length === cells); });
}

/** Throws where such words would reach the person, a name or a file, unless what was given holds them itself. */
export function noSlip(words: string, given: string, where: string): void {
  const [slip] = SLIP.exec(words) ?? [];
  if (slip !== undefined && !given.includes(slip)) throw new Error(`“${slip}” would stand in ${where}: “${words.slice(Math.max(0, words.indexOf(slip) - 40), words.indexOf(slip) + slip.length + 20).trim()}”. Something you read is not there under that name. Print it, and take what is there.`);
}
