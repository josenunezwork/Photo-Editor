/**
 * Reads which command a sentence means, with weights learned from examples (`scripts/command-reader`).
 * It sees the words and nothing else, answers only with ids of its closed list, and runs nothing.
 */

/** Several small readers that learned apart from each other; their mean is steadier than any one of them. */
export interface CommandReader { readonly ids: readonly string[]; readonly parts: readonly ReaderPart[] }
export interface ReaderPart {
  readonly places: number;
  readonly width: number;
  /** How much each place counts beside the others of a sentence. */
  readonly pull: Float32Array;
  readonly vectors: Float32Array;
  readonly answers: Float32Array;
  readonly bias: Float32Array;
}
export interface CommandGuess { readonly id: string; readonly share: number }

export const COMMAND_READER_FORMAT = 'command-reader-2';

/** One spelling for what sounds the same; numbers keep their own word, and count as "some number" too. */
export function readerWords(sentence: string): string[] {
  return (sentence.toLowerCase().replace(/[’‘]/gu, "'").replace(/colour/gu, 'color').replace(/grey/gu, 'gray').replace(/centre/gu, 'center')
    .replace(/(\d) ?(?:%|percent)/gu, '$1 percent').replace(/(\d) ?(?:°|degrees?\b)/gu, '$1 degrees').replace(/(\d) ?(?::|\/|×|x|by) ?(\d)/gu, '$1:$2')
    .match(/[\p{L}\p{N}][\p{L}\p{N}':.]*/gu) ?? []).map(word => word.replace(/[':.]+$/u, '')).slice(0, 48);
}

/** `salt`: each part lays the same words into other places, so that two words share one in a single part only. */
function place(text: string, places: number, salt: number): number {
  let hash = 0x811c9dc5 ^ salt;
  for (let at = 0; at < text.length; at += 1) hash = Math.imul(hash ^ text.charCodeAt(at), 0x01000193);
  hash ^= hash >>> 15;
  return (Math.imul(hash, 0x2c1b3c6d) >>> 0) % places;
}

/** A number by its size, so "1200 wide" and "900 wide" are the same wish; quarter turns and ratios say more than an amount. */
const amount = (word: string): string => /^(?:90|180|270)$|\d:\d/u.test(word) ? word : /^\d/u.test(word) ? `#${Math.min(4, /^\d+/u.exec(word)![0].length)}` : '#';

/** Words, neighboring words and groups of letters; the letters still meet when a finger slipped. */
export function readerPlaces(words: readonly string[], places: number, salt: number): number[] {
  const found = new Set<number>();
  const plain = words.map(word => /\d/u.test(word) ? amount(word) : word);
  words.forEach((word, at) => {
    found.add(place(`w ${word}`, places, salt));
    if (plain[at] !== word) found.add(place(`w ${plain[at]}`, places, salt));
    if (at > 0) found.add(place(`p ${plain[at - 1]} ${plain[at]}`, places, salt));
    if (at > 1) found.add(place(`s ${plain[at - 2]} ${plain[at]}`, places, salt));
    if (/\d/u.test(word)) return;
    const edged = `<${word}>`;
    for (let size = 3; size <= 5; size += 1) for (let from = 0; from + size <= edged.length; from += 1) found.add(place(edged.slice(from, from + size), places, salt));
  });
  return [...found];
}

/** Every answer with its share of the certainty, likeliest first. */
export function guessCommands({ ids, parts }: CommandReader, sentence: string): CommandGuess[] {
  const words = readerWords(sentence), shares = new Float64Array(ids.length);
  if (words.length === 0) return [];
  parts.forEach(({ places, width, pull, vectors, answers, bias }, salt) => {
    const mean = new Float32Array(width);
    let all = 0;
    for (const at of readerPlaces(words, places, salt)) {
      const weight = Math.exp(pull[at]!);
      all += weight;
      for (let i = 0; i < width; i += 1) mean[i]! += weight * vectors[at * width + i]!;
    }
    const scores = ids.map((_, id) => {
      let score = bias[id]!;
      for (let i = 0; i < width; i += 1) score += answers[id * width + i]! * mean[i]! / all;
      return Math.exp(score);
    });
    const sum = scores.reduce((total, score) => total + score, 0);
    scores.forEach((score, id) => { shares[id]! += score / sum / parts.length; });
  });
  return ids.map((id, at) => ({ id, share: shares[at]! })).sort((a, b) => b.share - a.share || (a.id < b.id ? -1 : 1));
}

/**
 * The file: the length of its head (4 bytes), the head as JSON, then for each part four tables of whole numbers, each scaled by
 * the one number the head names: pull and bias and answers in 8 bits, vectors in 4 bits, two to a byte.
 */
export function openCommandReader(file: ArrayBuffer): CommandReader {
  const headLength = new DataView(file).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 4, headLength))) as { format: string; places: number; width: number; scales: readonly (readonly [number, number, number, number])[]; ids: readonly string[] };
  if (head.format !== COMMAND_READER_FORMAT) throw new Error('This is no command reader file.');
  const { places, width, ids } = head;
  let from = 4 + headLength;
  const bytes = (length: number): Int8Array => { const part = new Int8Array(file, from, length); from += length; return part; };
  const wide = (length: number, scale: number) => Float32Array.from(bytes(length), value => value * scale);
  const parts = head.scales.map((scales): ReaderPart => {
    const pull = wide(places, scales[0]), bias = wide(ids.length, scales[1]), answers = wide(ids.length * width, scales[2]);
    const packed = bytes(places * width / 2), vectors = new Float32Array(places * width);
    packed.forEach((pair, at) => { vectors[at * 2] = (pair << 28 >> 28) * scales[3]; vectors[at * 2 + 1] = (pair >> 4) * scales[3]; });
    return { places, width, pull, bias, answers, vectors };
  });
  return { ids, parts };
}
