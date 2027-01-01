/** A program written again from any stage on, after its result was checked: what is wrong shows late and may have been made early. */
import { isNamedStage, programIn, stageIn, stagesOf, type ProgramStage } from './programStages';

/** Where the mend may be made, and what an answer that is written anew holds. */
export const ANY_STAGE = 'It may come from any stage: a mask or a cut made early shows late.';
/** A stage that is not in an answer was most often forgotten: to go it has to be named. */
export const TAKEN_OUT = 'A stage that you leave out stays as it was. To take one out, or where you joined it to another, write its `# stage:` line with only `pass` under it.';
export const ANEW_FROM_THERE = `Write anew every stage from the first one you change on, each under its \`# stage:\` line, as one block. The stages before it stay in memory and do not run again. ${TAKEN_OUT}`;

/** A part that went on after a look has no line of its own; here it gets one, by which an answer names it. */
const withLine = (stage: ProgramStage): string => (isNamedStage(stage) ? stage.code : `# stage: ${stage.title}\n${stage.code}`);
/** All of a program as its writer sees it. */
export const programSaid = (program: readonly ProgramStage[]): string => (program.length === 1 ? program[0]!.code : program.map(withLine).join('\n\n'));

/** The stages of a whole program that was shown by `programSaid` and changed anywhere. What stayed as it was is the very stage of before, so a run goes on from the first that differs. */
export function stagesFrom(text: string, before: readonly ProgramStage[]): readonly ProgramStage[] {
  if (before.length === 1) return text.trimEnd() === before[0]!.code ? before : [{ ...before[0]!, code: text.trimEnd() }];
  return stagesOf(text).map((stage) => before.find((one) => withLine(one).trimEnd() === stage.code) ?? stage);
}

/** So much of a stage at least, as where one is asked for alone (oneGo.ts). */
const LEAST = 0.25;
/** Whether what came back under the name of a stage is all of it, and not only the lines that were changed. */
function isWhole({ code }: ProgramStage, before: ProgramStage, beside: readonly ProgramStage[]): boolean {
  const names = beside.flatMap((one) => one.code.match(/[A-Za-z_]\w*/gu) ?? []);
  return stageIn(`\`\`\`python\n${code}\n\`\`\``, before, { isAsked: true, inMemory: names, least: before.code.length * LEAST }) !== null;
}

const isTakenOut = ({ code }: ProgramStage): boolean => code.replace(/^# ?stage[ \t]*:.*$/imu, '').trim() === 'pass';
/** Where each stage of an answer stood before, or -1: first the very same ones, then those of one name. Several of a name are told apart from the end on, for an answer holds all from the first changed one on. */
function stoodAt(made: readonly ProgramStage[], before: readonly ProgramStage[]): readonly number[] {
  const at = made.map(() => -1), free = new Set(before.keys());
  for (const isIt of [(one: ProgramStage, old: ProgramStage) => one.code === old.code, (one: ProgramStage, old: ProgramStage) => one.title === old.title]) {
    for (let n = made.length - 1; n >= 0; n -= 1) {
      if (at[n]! >= 0) continue;
      at[n] = before.findLastIndex((old, k) => free.has(k) && isIt(made[n]!, old));
      free.delete(at[n]!);
    }
  }
  return at;
}

/** An answer that holds every stage from the first changed one on. `shownAt`: the stage in which the fault shows, for an answer that names none. Null where it holds no whole block, only a part of a stage, or nothing that hands over. */
export function rewritten(answer: string, before: readonly ProgramStage[], shownAt: number): readonly ProgramStage[] | null {
  const code = programIn(answer);
  if (code === null) return null;
  const isNamed = stagesOf(code).some(isNamedStage), only = isNamed && before.length > 1 ? null : stageIn(answer, before[shownAt]!, { isAsked: true });
  if (!isNamed && !only) return null;
  if (before.length === 1) return only && stagesFrom(only.code, before);
  const made = stagesFrom(only?.code ?? code, before), stood = stoodAt(made, before);
  const isLast = ({ code: own }: ProgramStage): boolean => /\bcg\.finish\(/u.test(own);
  const at = made.map((stage, n) => (stood[n]! < 0 && isLast(stage) && !stood.includes(before.length - 1) ? before.length - 1 : stood[n]!));
  if (made.some((stage, n) => at[n]! >= 0 && !isTakenOut(stage) && stage.code !== before[at[n]!]!.code && !isWhole(stage, before[at[n]!]!, [...before.slice(0, at[n]!), ...made.filter((one) => one !== stage)]))) return null;
  /** What an answer leaves out stays. What it holds stands where the answer has it, and nowhere else. */
  const leftOut = (from: number, to = before.length): readonly ProgramStage[] => before.slice(from, to).filter((_, n) => !at.includes(from + n));
  // New stages before the first that is known stand where the fault shows.
  let next = at[0]! >= 0 ? at[0]! : Math.min(shownAt, ...at.filter((n) => n >= 0));
  const out = [...leftOut(0, next)];
  for (const [n, stage] of made.entries()) {
    const known = at[n]!, own = isTakenOut(stage) ? [] : [stage];
    // A new stage takes the place of one.
    if (known >= next) { out.push(...leftOut(next, known), ...own); next = known + 1; } else { out.push(...own); if (known < 0 && own.length) next = Math.min(next + 1, ...at.slice(n).filter((one) => one >= next)); }
  }
  if (!made.some(isLast)) out.push(...leftOut(next));
  return before.some(isLast) && !out.some(isLast) ? null : out;
}
