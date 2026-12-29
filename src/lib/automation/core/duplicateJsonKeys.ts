/**
 * Validates RFC 8259 JSON syntax, nesting depth, and duplicate-key absence at every depth
 * (including Unicode-escaped duplicates such as `\u006eame` vs `name`) before `JSON.parse` can drop earlier keys.
 */
export function hasNoDuplicateJsonKeys(text: string, maxDepth: number): boolean {
  const len = text.length;
  let pos = 0;

  const skipWs = (): void => {
    while (pos < len) {
      const ch = text.charCodeAt(pos);
      if (ch === 0x20 || ch === 0x09 || ch === 0x0a || ch === 0x0d) {
        pos += 1;
      } else {
        break;
      }
    }
  };

  const isHex = (code: number): boolean =>
    (code >= 0x30 && code <= 0x39)
    || (code >= 0x41 && code <= 0x46)
    || (code >= 0x61 && code <= 0x66);

  const parseStringSlice = (): string | null => {
    if (pos >= len || text.charCodeAt(pos) !== 0x22) return null;
    const start = pos;
    pos += 1;
    while (pos < len) {
      const ch = text.charCodeAt(pos);
      if (ch === 0x22) {
        pos += 1;
        return text.slice(start, pos);
      }
      if (ch < 0x20) return null;
      if (ch === 0x5c) {
        pos += 1;
        if (pos >= len) return null;
        const esc = text.charCodeAt(pos);
        if (
          esc === 0x22 || esc === 0x5c || esc === 0x2f
          || esc === 0x62 || esc === 0x66 || esc === 0x6e
          || esc === 0x72 || esc === 0x74
        ) {
          pos += 1;
        } else if (esc === 0x75) {
          if (pos + 4 >= len) return null;
          for (let h = 1; h <= 4; h += 1) {
            if (!isHex(text.charCodeAt(pos + h))) return null;
          }
          pos += 5;
        } else {
          return null;
        }
      } else {
        pos += 1;
      }
    }
    return null;
  };

  const parseNumber = (): boolean => {
    if (pos < len && text.charCodeAt(pos) === 0x2d) pos += 1;
    if (pos >= len) return false;
    const first = text.charCodeAt(pos);
    if (first === 0x30) {
      pos += 1;
    } else if (first >= 0x31 && first <= 0x39) {
      pos += 1;
      while (pos < len) {
        const d = text.charCodeAt(pos);
        if (d >= 0x30 && d <= 0x39) pos += 1;
        else break;
      }
    } else {
      return false;
    }
    if (pos < len && text.charCodeAt(pos) === 0x2e) {
      pos += 1;
      const fracStart = pos;
      while (pos < len) {
        const d = text.charCodeAt(pos);
        if (d >= 0x30 && d <= 0x39) pos += 1;
        else break;
      }
      if (pos === fracStart) return false;
    }
    if (pos < len && (text.charCodeAt(pos) === 0x65 || text.charCodeAt(pos) === 0x45)) {
      pos += 1;
      if (pos < len && (text.charCodeAt(pos) === 0x2b || text.charCodeAt(pos) === 0x2d)) {
        pos += 1;
      }
      const expStart = pos;
      while (pos < len) {
        const d = text.charCodeAt(pos);
        if (d >= 0x30 && d <= 0x39) pos += 1;
        else break;
      }
      if (pos === expStart) return false;
    }
    return true;
  };

  const parseValue = (depth: number): boolean => {
    skipWs();
    if (pos >= len) return false;
    const ch = text.charCodeAt(pos);
    if (ch === 0x7b) {
      if (depth + 1 > maxDepth) return false;
      pos += 1;
      skipWs();
      if (pos < len && text.charCodeAt(pos) === 0x7d) {
        pos += 1;
        return true;
      }
      const seenKeys = new Set<string>();
      for (;;) {
        skipWs();
        const rawKey = parseStringSlice();
        if (rawKey === null) return false;
        let decodedKey: string;
        try {
          decodedKey = JSON.parse(rawKey) as string;
        } catch {
          return false;
        }
        if (seenKeys.has(decodedKey)) return false;
        seenKeys.add(decodedKey);
        skipWs();
        if (pos >= len || text.charCodeAt(pos) !== 0x3a) return false;
        pos += 1;
        if (!parseValue(depth + 1)) return false;
        skipWs();
        if (pos >= len) return false;
        const sep = text.charCodeAt(pos);
        if (sep === 0x2c) {
          pos += 1;
          continue;
        }
        if (sep === 0x7d) {
          pos += 1;
          return true;
        }
        return false;
      }
    }
    if (ch === 0x5b) {
      if (depth + 1 > maxDepth) return false;
      pos += 1;
      skipWs();
      if (pos < len && text.charCodeAt(pos) === 0x5d) {
        pos += 1;
        return true;
      }
      for (;;) {
        if (!parseValue(depth + 1)) return false;
        skipWs();
        if (pos >= len) return false;
        const sep = text.charCodeAt(pos);
        if (sep === 0x2c) {
          pos += 1;
          continue;
        }
        if (sep === 0x5d) {
          pos += 1;
          return true;
        }
        return false;
      }
    }
    if (ch === 0x22) {
      return parseStringSlice() !== null;
    }
    if (ch === 0x74) {
      if (text.startsWith('true', pos)) {
        pos += 4;
        return true;
      }
      return false;
    }
    if (ch === 0x66) {
      if (text.startsWith('false', pos)) {
        pos += 5;
        return true;
      }
      return false;
    }
    if (ch === 0x6e) {
      if (text.startsWith('null', pos)) {
        pos += 4;
        return true;
      }
      return false;
    }
    if (ch === 0x2d || (ch >= 0x30 && ch <= 0x39)) {
      return parseNumber();
    }
    return false;
  };

  if (!parseValue(0)) return false;
  skipWs();
  return pos === len;
}
