/** The text of a program: taken out of an answer, and split at its lines `# stage: …` where the writer gave it such lines. */
export interface ProgramStage { readonly title: string; /** With its own stage line, so that a line number in an error is the one the writer sees. */ readonly code: string }

const WHOLE = 'the whole program';
/** Whether the writer made a stage of it: such a one is understood without the rest. */
export const isNamedStage = ({ code }: ProgramStage): boolean => LINE.test(code);

const BLOCK = /```(?:python|py)?[ \t]*\r?\n([\s\S]*?)```/giu, LINE = /^# ?stage\s*:[ \t]*(.*)$/imu;

/** The longest block of an answer, or null where there is none that ends. */
export function programIn(answer: string): string | null {
  const blocks = [...answer.matchAll(BLOCK)].map(([, code]) => code!.trimEnd()).filter((code) => code.trim());
  return blocks.length ? blocks.reduce((long, one) => (one.length > long.length ? one : long)) : null;
}

/** What stands before the first stage line belongs to the first stage. A program without such a line is one stage. */
export function stagesOf(program: string, untitled = WHOLE): readonly ProgramStage[] {
  const parts = program.split(/^(?=# ?stage\s*:)/imu), first = parts[0]!;
  const whole = parts.length > 1 && !LINE.test(first) ? [first + parts[1]!, ...parts.slice(2)] : parts;
  return whole.map((code) => ({ title: LINE.exec(code)?.[1]?.trim().slice(0, 120) || untitled, code: code.trimEnd() }));
}

const CHANGE = /^<{5,}[^\n]*\n([\s\S]*?)^={5,}[ \t]*\n([\s\S]*?)^>{5,}[^\n]*$/gmu, BEGINS = /^<{5,}/gmu;
/** The code with the changes of an answer laid in. `unfit`: some of them do not say for sure where they belong, so none is laid in. Null where the answer holds no change. */
export function changedBy(answer: string, code: string): string | 'unfit' | null {
  const said = answer.replaceAll('\r\n', '\n'), begun = said.match(BEGINS)?.length ?? 0, lines = code.split('\n'), plain = lines.map((line) => line.trimEnd());
  if (!begun) return null;
  const linesOf = (part: string): string[] => (part ? part.replace(/\n$/u, '').split('\n') : []);
  const changes = [...said.matchAll(CHANGE)].map(([, old, made]) => {
    const from = linesOf(old!).map((line) => line.trimEnd()), places = plain.flatMap((_, at) => (from.length && from.every((line, n) => plain[at + n] === line) ? [at] : []));
    return { at: places.length === 1 && from.some(Boolean) ? places[0]! : -1, many: from.length, made: linesOf(made!) };
  }).sort((a, b) => a.at - b.at);
  if (changes.length !== begun || changes.some(({ at }, n) => at < 0 || (n > 0 && at < changes[n - 1]!.at + changes[n - 1]!.many))) return 'unfit';
  for (const { at, made, many } of changes.reverse()) lines.splice(at, many, ...made);
  return lines.join('\n').trimEnd();
}

/** An answer to a question for one stage: all of it is that stage, whatever lines it holds, or the changes to it. */
export function stageIn(answer: string, before: ProgramStage): ProgramStage | null {
  const changed = changedBy(answer, before.code), code = changed ?? programIn(answer);
  return code === null || code === 'unfit' ? null : { title: before.title, code: LINE.test(code) || !isNamedStage(before) ? code : `# stage: ${before.title}\n${code}` };
}

const WORD = String.raw`[A-Za-z_]\w*`, GIVEN = new RegExp(String.raw`^[ \t]*(?:(?:def|class)[ \t]+(${WORD})|(${WORD}(?:[ \t]*,[ \t]*${WORD})*)[ \t]*=(?!=))`, 'gmu');
/** The names that a stage gives something and that a later stage writes. */
export function namesUsedLater(program: readonly ProgramStage[], at: number): readonly string[] {
  const names = new Set([...program[at]!.code.matchAll(GIVEN)].flatMap(([, own, values]) => own ?? values!.split(',').map((one) => one.trim()))), later = new Set(program.slice(at + 1).flatMap(({ code }) => code.match(/[A-Za-z_]\w*/gu) ?? []));
  return [...names].filter((name) => later.has(name));
}
