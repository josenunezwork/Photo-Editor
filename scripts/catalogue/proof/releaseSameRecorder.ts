import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { deserialize, serialize } from 'node:v8';

/** The parts of a release that only turn values into values: every call the tests make is recorded and made again. */
export const RECORDED = ['combineReleaseReport', 'releaseReport', 'releaseSummaryText', 'releaseTreeSummaryText', 'combineReleaseTree',
  'parseReleaseArgs', 'heldReleaseSources', 'releaseFallbackEdge'] as const;

export interface RecordedCall { readonly name: string; readonly file: string; readonly args: string; readonly result: string }

/** What a call gave, as the bytes a report would be written with; a refusal by its words. */
export function outcomeOf(call: () => unknown): string {
  try {
    return JSON.stringify(call(), (_key, value: unknown) => value instanceof Map ? { map: [...value] } : value) ?? 'undefined';
  } catch (error) { return 'refused: ' + (error instanceof Error ? error.message : String(error)); }
}

/** The words around the first place where two texts part. */
export function firstDifference(before: string, after: string): string {
  let at = 0;
  while (at < before.length && before[at] === after[at]) at++;
  const show = (text: string) => (at > 60 ? '...' : '') + text.slice(Math.max(0, at - 60), at + 100).trim();
  return `${show(before) || '(nothing)'}  ->  ${show(after) || '(nothing)'}`;
}

const seen = new Set<string>();
/** Wraps one function so that each different call is added to the file `RELEASE_SAME_CALLS` names. Its answer is untouched. */
export function recorded<A extends unknown[], R>(name: string, file: string, real: (...args: A) => R): (...args: A) => R {
  return (...args) => {
    const to = process.env.RELEASE_SAME_CALLS;
    if (to) {
      let bytes: Buffer | null = null;
      try { bytes = serialize(args); } catch { /* A call with a function in it cannot be made again elsewhere. */ }
      const id = bytes && createHash('sha256').update(name).update(bytes).digest('hex');
      if (bytes && id && !seen.has(id)) {
        seen.add(id);
        const again = deserialize(bytes) as A;
        const line: RecordedCall = { name, file, args: bytes.toString('base64'), result: outcomeOf(() => real(...again)) };
        appendFileSync(to, JSON.stringify(line) + '\n');
      }
    }
    return real(...args);
  };
}

/** The same module with its recorded functions wrapped, for calls from tests and from inside the module; null when it defines none. */
export function withRecording(code: string, file: string, recorder: string): string | null {
  const found: string[] = [];
  const renamed = code.replace(new RegExp(`^export function (${RECORDED.join('|')})(?=[(<])`, 'gmu'), (_all, name: string) => {
    found.push(name);
    return `function recordedReal_${name}`;
  });
  if (!found.length) return null;
  return `import { recorded as recordedCall } from ${JSON.stringify(recorder)};\n${renamed}\n`
    + found.map(name => `export const ${name} = recordedCall(${JSON.stringify(name)}, ${JSON.stringify(file)}, recordedReal_${name});`).join('\n') + '\n';
}
