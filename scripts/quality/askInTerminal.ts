import type { Readable, Writable } from 'node:stream';
import { createInterface } from 'node:readline';
import { setTimeout as wait } from 'node:timers/promises';
import { QUALITY_LIMIT_ASK_TWICE_MICROS } from '@/lib/run/quality/choice';
import { dollars, QUALITY_AGENT_LINE, QUALITY_TERMINAL, qualityWords } from '@/lib/run/quality/words';

export const AGENT_VARIABLES = ['AI_AGENT', 'CLAUDECODE', 'CODEX_SANDBOX', 'CODEX_SANDBOX_NETWORK_DISABLED', 'CODEX_THREAD_ID', 'GEMINI_CLI', 'CURSOR_AGENT', 'OPENCODE', 'CI'] as const;

export function personAtTerminal(environment: NodeJS.ProcessEnv = process.env, streams: readonly { readonly isTTY?: boolean }[] = [process.stdin, process.stderr]): boolean {
  return streams.every(stream => stream.isTTY === true) && AGENT_VARIABLES.every(name => !environment[name]);
}

function wrapped(text: string, indent: string, width = 92): string {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    if (line && line.length + word.length + 1 > width - indent.length) { lines.push(line); line = word; } else line = line ? line + ' ' + word : word;
  }
  return [...lines, line].map(item => indent + item + '\n').join('');
}

export type TerminalAnswer = { readonly quality: 'best'; readonly limitMicros: number } | { readonly quality: 'this-mac' };

export async function askQualityInTerminal(options: {
  readonly folder: string; readonly limitMicros: number;
  readonly onePhotoMicros: number;
  readonly input: Readable; readonly output: Writable; readonly drainMs?: number;
}): Promise<TerminalAnswer | null> {
  const { input, output } = options;
  const words = qualityWords('folder', options.folder, dollars(options.limitMicros));
  // Drain stdin before showing the prompt so keys typed beforehand cannot answer the consent question.
  const ignore = () => undefined;
  input.on('data', ignore);
  await wait(options.drainMs ?? 150);
  input.off('data', ignore);
  output.write('\n' + wrapped(words.title, '') + '\n');
  output.write(wrapped(words.best.name + ' (suggested)', '  '));
  for (const [label, text] of words.best.rows) output.write(wrapped(`${label}: ${text}`, '    '));
  for (const line of words.best.more) output.write(wrapped(line, '    '));
  output.write('\n' + wrapped(words.mac.name, '  ') + wrapped(words.mac.line, '    '));
  output.write('\n' + wrapped(words.saved, '') + wrapped(QUALITY_AGENT_LINE, '') + '\n');

  const lines = createInterface({ input, output, terminal: false });
  const typed = lines[Symbol.asyncIterator]();
  let limitMicros = options.limitMicros, large: number | null = null;
  try {
    for (;;) {
      output.write(QUALITY_TERMINAL.ask(limitMicros));
      const next = await typed.next();
      if (next.done) return null;
      const answer = next.value.trim().toLowerCase();
      if (answer === 'yes') return { quality: 'best', limitMicros };
      if (answer === 'mac') return { quality: 'this-mac' };
      const amount = /^\$(\d{1,4}(?:\.\d{1,2})?)$/u.exec(answer);
      if (!amount) {
        output.write((!answer ? QUALITY_TERMINAL.empty : /^\d{1,4}(?:\.\d{1,2})?$/u.test(answer) ? QUALITY_TERMINAL.number(answer) : QUALITY_TERMINAL.other) + '\n');
        continue;
      }
      const micros = Math.round(Number(amount[1]) * 1_000_000);
      if (micros < options.onePhotoMicros) { output.write(QUALITY_TERMINAL.tooLow(options.onePhotoMicros) + '\n'); continue; }
      if (micros > QUALITY_LIMIT_ASK_TWICE_MICROS && large !== micros) {
        large = micros;
        output.write(QUALITY_TERMINAL.high(micros) + '\n');
        continue;
      }
      limitMicros = micros;
      output.write(QUALITY_TERMINAL.limit(limitMicros) + '\n');
    }
  } finally { lines.close(); }
}
