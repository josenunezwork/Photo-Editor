// Scoped package identity follows campaign core/installation.mjs; conditional-map order is binding.
export const command = 'node scripts/featureProjects/workingSet/cli.mjs';
export const script = 'studio:working-files';
const objectText = entries => `{${[...entries].map(([key, value]) => `${JSON.stringify(key)}:${value.text}`).join(',')}}`;

/** Preserve number lexemes and all data; reject ambiguous keys before projecting the fixed npm dispatch. */
function strictJson(bytes) {
  if (bytes.length > 4 * 1024 ** 2) throw new Error('working-set-package-cap');
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  let offset = 0, count = 0;
  const fail = () => { throw new Error('working-set-package-refused'); };
  const space = () => { while (/[\t\n\r ]/u.test(text[offset] ?? '\0')) offset++; };
  function string() {
    const match = /^"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*"/u.exec(text.slice(offset));
    if (!match) return fail();
    offset += match[0].length; return JSON.parse(match[0]);
  }
  function value(depth = 0) {
    if (++count > 100000 || depth > 64) return fail();
    space(); const start = text[offset++];
    if (start === '{' || start === '[') {
      const entries = new Map(), values = [], end = start === '{' ? '}' : ']';
      space();
      if (text[offset] !== end) for (;;) {
        if (start === '{') {
          space(); const key = string();
          if (entries.has(key) || ['__proto__', 'prototype', 'constructor'].includes(key)) return fail();
          space(); if (text[offset++] !== ':') return fail();
          entries.set(key, value(depth + 1));
        } else values.push(value(depth + 1).text);
        space(); if (text[offset] !== ',') break; offset++;
      }
      if (text[offset++] !== end) return fail();
      return start === '{' ? { entries, text: objectText(entries) } : { text: `[${values.join(',')}]` };
    }
    offset--;
    if (start === '"') { const scalar = string(); return { scalar, text: JSON.stringify(scalar) }; }
    const match = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/u.exec(text.slice(offset));
    if (!match) return fail();
    offset += match[0].length; return { text: match[0] };
  }
  const result = value(); space(); if (offset !== text.length) return fail(); return result;
}


/** Keep every non-script value and its order; scripts never grant renderer authority. */
export function rendererPackage(bytes) {
  const metadata = strictJson(bytes), scripts = metadata.entries?.get('scripts')?.entries;
  if (!scripts || [...scripts.values()].some(value => typeof value.scalar !== 'string')) throw new Error('working-set-scripts-refused');
  metadata.entries.set('scripts', { text: '{}' });
  return Buffer.from(objectText(metadata.entries));
}

export function checkDispatch(bytes) {
  const scripts = strictJson(bytes).entries?.get('scripts')?.entries;
  if (scripts?.get(script)?.scalar !== command || scripts.has('pre' + script) || scripts.has('post' + script)) {
    throw new Error('working-set-dispatch-refused: exact studio:working-files alias and absent pre/post hooks required');
  }
}
