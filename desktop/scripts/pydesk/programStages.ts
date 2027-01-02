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
/** The code with the changes of an answer laid in. `unfit`: some of them do not say for sure where they belong, or the answer ends in its middle, so none is laid in. Null where the answer holds no change. */
export function changedBy(answer: string, code: string): string | 'unfit' | null {
  const said = answer.replaceAll('\r\n', '\n'), begun = said.match(BEGINS)?.length ?? 0, lines = code.split('\n'), plain = lines.map((line) => line.trimEnd());
  if (!begun) return null;
  // Cut off after a whole change, it may have had more.
  if ((said.match(/^[ \t]*```/gmu)?.length ?? 0) % 2) return 'unfit';
  const linesOf = (part: string): string[] => (part ? part.replace(/\n$/u, '').split('\n') : []);
  const changes = [...said.matchAll(CHANGE)].map(([, old, made]) => {
    const from = linesOf(old!).map((line) => line.trimEnd()), places = plain.flatMap((_, at) => (from.length && from.every((line, n) => plain[at + n] === line) ? [at] : []));
    return { at: places.length === 1 && from.some(Boolean) ? places[0]! : -1, many: from.length, made: linesOf(made!) };
  }).sort((a, b) => a.at - b.at);
  if (changes.length !== begun || changes.some(({ at }, n) => at < 0 || (n > 0 && at < changes[n - 1]!.at + changes[n - 1]!.many))) return 'unfit';
  for (const { at, made, many } of changes.reverse()) lines.splice(at, many, ...made);
  return lines.join('\n').trimEnd();
}

const WORD = String.raw`[A-Za-z_]\w*`, GIVEN = new RegExp(String.raw`^[ \t]*(?:(?:def|class)[ \t]+(${WORD})|(${WORD}(?:[ \t]*,[ \t]*${WORD})*)[ \t]*=(?!=))`, 'gmu');

const ASIDE = /("""|''')[\s\S]*?\1|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|#[^\n]*/gu, ENDS = /\bcg\.(?:finish|look|ask)\(/u;
/** What no whole program holds: marks of a change, and a diff. */
const MARKS = [/^[ \t]*(?:<{4,}|>{4,})/mu, /^[ \t]*@@ .*@@/mu, /^-(?!\d)[^\n]*\n(?:[-+ ][^\n]*\n)*\+/mu], LEFT_OUT = /^[ \t]*(?:#[ \t]*)?(?:\.\.\.|…)/mu;
const shows = (code: string, before: string) => (sign: RegExp): boolean => sign.test(code) && !sign.test(before);
const wordsIn = (text: string): readonly string[] => text.match(/[A-Za-z_]\w*/gu) ?? [];
const GIVES = [
  GIVEN, /^[ \t]*(\(?[\w \t,*]+(?:\)[ \t]*)?)=(?!=)/gmu, /([A-Za-z_]\w*)[ \t]*:?=(?!=)/gu, /^[ \t]*(\w+)[ \t]*:[^=\n]+=(?!=)/gmu, /\bfor\s+([^:\n]+?)\s+in\b/gu,
  /\blambda\b([^:\n]*):/gu, /\bdef\s+\w+\s*\(([^)]*)\)/gu, /\bimport\s+([^\n]+)/gu, /\bas\s+(\w+)/gu,
];
/** Every name that the code may give something, in whatever way. */
const givenIn = (code: string): ReadonlySet<string> => new Set(GIVES.flatMap((way) => [...code.matchAll(way)].flatMap(([, ...parts]) => wordsIn(parts.filter(Boolean).join(' ')))));
/** As long as this share of the old code, an answer to a question for the whole is the whole: 77 of 78 saved rewrites were. */
const WHOLE_SHARE = 2 / 3;
/**
 * Whether new code can stand in the place of the code before it, and is not only the lines of it that are to become others. Laid in for the whole, such a part would be all that is left of a program.
 * It is a part where it says so itself, where it no longer hands over, and where it uses a name that only the code before it gave something. Names are read
 * from the text and not by Python, so a right program can look like a part: where the whole was asked for and it is long enough, only marks count (`isAsked`). `inMemory`: the names that are there without that code.
 */
function isWhole(code: string, before: string, { inMemory = [], isAsked = false }: StageAsked): boolean {
  const isIn = shows(code, before);
  if (MARKS.some(isIn)) return false;
  if (isAsked && code.length >= before.length * WHOLE_SHARE) return true;
  if (isIn(LEFT_OUT) || (ENDS.test(before) && !ENDS.test(code))) return false;
  const plain = code.replace(ASIDE, "''"), given = givenIn(plain), gone = new Set([...before.replace(ASIDE, "''").matchAll(GIVEN)].flatMap(([, own, values]) => own ?? wordsIn(values!)).filter((name) => !given.has(name) && !inMemory.includes(name)));
  return ![...plain.matchAll(/(?<![\w.])[A-Za-z_]\w*/gu)].some(([name]) => gone.has(name));
}
/** `isAsked`: for the whole stage, and not for changes to it. `least`: letters below which an answer is no whole stage. */
export interface StageAsked { readonly inMemory?: readonly string[]; readonly isAsked?: boolean; readonly least?: number }
/** An answer to a question for one stage: all of it is that stage, whatever lines it holds, or the changes to it. Null where it is neither for sure. */
export function stageIn(answer: string, before: ProgramStage, asked: StageAsked = {}): ProgramStage | null {
  const changed = changedBy(answer, before.code), said = changed === null ? programIn(answer) : null, code = changed ?? (said !== null && said.length >= (asked.least ?? 0) && isWhole(said, before.code, asked) ? said : null);
  return code === null || code === 'unfit' ? null : { title: before.title, code: LINE.test(code) || !isNamedStage(before) ? code : `# stage: ${before.title}\n${code}` };
}

const plainOf = (code: string): string => code.replace(ASIDE, (one) => one.replace(/[^\n]/gu, ' '));
/** A `cg.look` under a name of its own. */
const RENAMED = /\bcg\.look\b(?!\()|\bfrom[ \t]+cg[\w.]*[ \t]+import[ \t]+(?:\([^)]*|[^\n(]*)\blook\b/u;
/** A helper may look: its look ends the cell before the one at the margin is reached, and what stands between never runs. */
const mayLookElsewhere = (program: readonly ProgramStage[], at: number): boolean => program.some(({ code }, n) => {
  const plain = plainOf(code);
  return RENAMED.test(plain) || (n < at && [...plain.matchAll(/\bcg\.look\(/gu)].some(({ index }) => index > 0 && plain[index - 1] !== '\n'));
});

/**
 * A stage whose look nobody is left to answer, as the stages that run instead: what stands behind the look is a stage of its own, called `title`, for a look ends its stage.
 * Null where that cannot be said for sure: its first `cg.look` is no statement of its own at the left margin, an earlier helper or a second name may look, or nothing behind it can go on.
 */
export function pastLook(program: readonly ProgramStage[], at: number, title: string): readonly ProgramStage[] | null {
  const stage = program[at]!, isLast = at === program.length - 1, { code } = stage, plain = plainOf(code), from = plain.search(/\bcg\.look\(/u);
  if (mayLookElsewhere(program, at) || from < 0 || (from > 0 && plain[from - 1] !== '\n') || /\\\r?\n$/u.test(code.slice(0, from))) return null;
  let open = 0, to = 0;
  for (; to < plain.length; to += 1) {
    if ('([{'.includes(plain[to]!)) open += 1;
    // Where the look begins no bracket may be open, and it ends where its own one closes.
    else if (')]}'.includes(plain[to]!)) { open -= 1; if (to > from && open === 0) break; }
    if (to === from && open !== 0) return null;
  }
  const end = plain.indexOf('\n', to), cut = end < 0 ? plain.length : end;
  if (to === plain.length || plain.slice(to + 1, cut).trim()) return null;
  if (!plain.slice(cut).trim()) return isLast ? null : [stage];
  if (isLast && !/\bcg\.finish\(/u.test(plain.slice(cut))) return null;
  return [{ title: stage.title, code: code.slice(0, cut).trimEnd() }, ...stagesOf(code.slice(cut).replace(/^(?:[ \t]*\r?\n)+/u, ''), title)];
}

/** The names that a stage gives something outside of a function. They are gone with it when it crashes. */
export const namesSetIn = (code: string): readonly string[] => [...new Set([...code.replace(ASIDE, "''").matchAll(GIVEN)].filter(([line]) => !/^[ \t]/u.test(line)).flatMap(([, own, values]) => own ?? wordsIn(values!)))];

/** The names that a stage gives something and that a later stage writes. */
export function namesUsedLater(program: readonly ProgramStage[], at: number): readonly string[] {
  const names = new Set([...program[at]!.code.matchAll(GIVEN)].flatMap(([, own, values]) => own ?? values!.split(',').map((one) => one.trim()))), later = new Set(program.slice(at + 1).flatMap(({ code }) => code.match(/[A-Za-z_]\w*/gu) ?? []));
  return [...names].filter((name) => later.has(name));
}
