import { hash } from './contract';

interface Entry { number: number; generation: number; offset: number }

/** Only equal-length dates in a standalone classic-xref Info dictionary are ignored. */
export function pdfContentDigest(bytes: Buffer): string {
  const original = hash(bytes);
  try {
    const source = bytes.toString('latin1');
    if (!source.startsWith('%PDF-1.')) return original;
    const ending = /startxref\s+(\d+)\s+%%EOF\s*$/u.exec(source);
    if (!ending) return original;
    const xrefOffset = Number(ending[1]);
    const tail = source.slice(xrefOffset);
    const xref = /^xref\s+0 (\d+)\s*\r?\n([\s\S]*?)trailer\s*(<<[\s\S]*?>>)\s*startxref/u.exec(tail);
    if (!xref || /\/(?:Prev|XRefStm|Encrypt)\b/u.test(xref[3])) return original;
    const count = Number(xref[1]);
    const lines = xref[2].trim().split(/\r?\n/u);
    if (count < 2 || count > 100_000 || lines.length !== count) return original;
    const entries: Entry[] = [];
    for (let number = 0; number < count; number++) {
      const match = /^(\d{10}) (\d{5}) ([nf]) ?$/u.exec(lines[number]);
      if (!match || (number === 0 && match[3] !== 'f') || (number > 0 && match[3] !== 'n')) return original;
      if (number) entries.push({ number, generation: Number(match[2]), offset: Number(match[1]) });
    }
    entries.sort((a, b) => a.offset - b.offset);
    const objects = new Map<number, string>();
    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index], next = entries[index + 1]?.offset ?? xrefOffset;
      if (entry.offset < 8 || next <= entry.offset || next > xrefOffset) return original;
      const segment = source.slice(entry.offset, next);
      const header = new RegExp(`^${entry.number} ${entry.generation} obj\\s`);
      if (!header.test(segment) || !/endobj\s*$/u.test(segment)) return original;
      objects.set(entry.number, segment);
    }
    // Every stream length must end inside its own xref span, so an Info-looking image cannot be masked.
    for (const segment of objects.values()) {
      const stream = /\bstream\r?\n/u.exec(segment);
      if (!stream) continue;
      const dictionary = segment.slice(0, stream.index);
      // Closed stream dictionaries exclude string/hex/comment tricks and encoded duplicate keys.
      const plain = /^\d+ \d+ obj\s*<<([\s/[\]A-Za-z0-9_.+-]*)>>\s*$/u.exec(dictionary);
      if (!plain || [...plain[1].matchAll(/\/Length\b/gu)].length !== 1) return original;
      const length = /\/Length\s+(\d+)(?:\s+(\d+)\s+R)?(?=\s|$)/u.exec(plain[1]);
      if (!length) return original;
      let depth = 0;
      for (const character of plain[1].slice(0, length.index)) {
        if (character === '[') depth++;
        else if (character === ']') depth--;
        if (depth < 0) return original;
      }
      if (depth !== 0) return original;
      let size = Number(length[1]);
      if (length[2] !== undefined) {
        const indirect = objects.get(size);
        const number = indirect && /^\d+ \d+ obj\s+(\d+)\s+endobj\s*$/u.exec(indirect);
        if (!number) return original;
        size = Number(number[1]);
      }
      const end = stream.index + stream[0].length + size;
      if (!Number.isSafeInteger(size) || size < 0 || !/^\r?\n?endstream\s+endobj\s*$/u.test(segment.slice(end))) return original;
    }
    const info = /\/Info\s+(\d+)\s+(\d+)\s+R\b/gu;
    const references = [...xref[3].matchAll(info)];
    if (references.length !== 1) return original;
    const number = Number(references[0][1]), generation = Number(references[0][2]);
    const entry = entries.find(item => item.number === number && item.generation === generation);
    const object = objects.get(number);
    if (!entry || !object) return original;
    const refPattern = new RegExp(`(?<![0-9])${number}\\s+${generation}\\s+R\\b`, 'gu');
    if ([...source.matchAll(refPattern)].length !== 1) return original;
    const dictionary = /^\d+ \d+ obj\s*<<([\s\S]*?)>>\s*endobj\s*$/u.exec(object);
    if (!dictionary) return original;
    // A closed sequence of literal-string fields excludes nested dictionaries, streams and references.
    const field = /\s*\/(Title|Author|Subject|Keywords|Creator|Producer|CreationDate|ModDate)\s*(\((?:\\[\s\S]|[^()\\])*\))/gy;
    let cursor = 0, dateCount = 0;
    const seen = new Set<string>(), normalized = Buffer.from(bytes);
    while (cursor < dictionary[1].length && dictionary[1].slice(cursor).trim()) {
      field.lastIndex = cursor;
      const match = field.exec(dictionary[1]);
      if (!match || seen.has(match[1])) return original;
      seen.add(match[1]); cursor = field.lastIndex;
      if (match[1] !== 'CreationDate' && match[1] !== 'ModDate') continue;
      if (!/^\(D:\d{14}(?:Z|[+-]\d{2}'\d{2}')?\)$/u.test(match[2])) return original;
      const start = entry.offset + object.indexOf('<<') + 2 + match.index + match[0].lastIndexOf(match[2]);
      normalized.fill(48, start + 1, start + match[2].length - 1);
      dateCount++;
    }
    return dateCount > 0 ? hash(normalized) : original;
  } catch { return original; }
}
