/** A program written again from any stage on, after its result was checked: what is wrong shows late and may have been made early. */
import { isNamedStage, programIn, stageIn, stagesOf, type ProgramStage } from './programStages';

/** Where the mend may be made, and what an answer that is written anew holds. */
export const ANY_STAGE = 'It may come from any stage: a mask or a cut made early shows late.';
export const ANEW_FROM_THERE = 'Write anew every stage from the first one you change on, each under its `# stage:` line, as one block. The stages before it stay in memory and do not run again.';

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

/** An answer that holds every stage from the first changed one on. `shownAt`: the stage in which the fault shows, for an answer that names none. Null where it holds no whole block, or only a part of a stage. */
export function rewritten(answer: string, before: readonly ProgramStage[], shownAt: number): readonly ProgramStage[] | null {
  const code = programIn(answer);
  if (code === null) return null;
  const isNamed = stagesOf(code).some(isNamedStage), only = isNamed && before.length > 1 ? null : stageIn(answer, before[shownAt]!, { isAsked: true });
  if (!isNamed && !only) return null;
  if (before.length === 1) return only && stagesFrom(only.code, before);
  const made = stagesFrom(only?.code ?? code, before);
  const isLast = ({ code: own }: ProgramStage): boolean => /\bcg\.finish\(/u.test(own);
  const at = made.map((stage) => { const known = before.findIndex(({ title }) => title === stage.title); return known < 0 && isLast(stage) ? before.length - 1 : known; });
  if (made.some((stage, n) => at[n]! >= 0 && stage !== before[at[n]!] && !isWhole(stage, before[at[n]!]!, [...before.slice(0, at[n]!), ...made.filter((one) => one !== stage)]))) return null;
  // New stages before the first that is known stand where the fault shows.
  const out = [...before.slice(0, at[0]! >= 0 ? at[0]! : Math.min(shownAt, ...at.filter((n) => n >= 0)))];
  let next = out.length;
  for (const [n, stage] of made.entries()) {
    const known = at[n]!;
    // What an answer leaves out stays. A new stage takes the place of one.
    if (known >= next) { out.push(...before.slice(next, known), stage); next = known + 1; } else { out.push(stage); if (known < 0) next = Math.min(next + 1, ...at.slice(n).filter((one) => one >= next)); }
  }
  return made.some(isLast) ? out : [...out, ...before.slice(next)];
}
