/**
 * Reads plain sentences out of a program while it is written: what it is going to do, and which layers it names. Only a
 * command that stands there counts, so nothing is said that the program does not hold. It is a plan and never a report: a
 * program may leave a branch out.
 */
export interface ProgramPlan { readonly steps: readonly string[]; /** Layers by the name or path the program uses, the last one last. */ readonly layers: readonly string[] }

type Say = (name: string | null) => string;
const some = (does: string, of: string, else_: string): Say => name => (name === null ? `${does} ${else_}` : `${does} ${of === '' ? '' : `${of} `}“${name}”`);
/** Commands of a layer or a doc: `logo.move(`. */
const OF_A_LAYER: Readonly<Record<string, Say>> = {
  move: some('Move', '', 'a layer'), resize: some('Change the size of', '', 'a layer'), setText: some('Change the words in', '', 'a text'), setColor: some('Change the color of', '', 'a layer'),
  remove: some('Remove', '', 'a layer'), setPicture: some('Change the picture in', '', 'a layer'), setMask: some('Hide a part of', '', 'a layer'), setEffects: some('Change the effects of', '', 'a layer'),
  put: some('Change the place in the stack of', '', 'a layer'), group: () => 'Put layers in a group', crop: () => 'Change the size of the page', saveCopy: () => 'Save the result',
};
const LOOKS = 'Look into what you gave';
/** Commands of their own: `cut(`. */
const ALONE: Readonly<Record<string, string>> = {
  cut: 'Cut a part out', resize: 'Change the size', turn: 'Turn it', widen: 'Make more room around it', words: 'Write words', change: 'Change colors', measure: 'Measure', areas: 'Look for separate things',
  openFile: LOOKS, readPicture: LOOKS, readText: LOOKS, newFile: 'Begin a new page', rename: 'Give files new names', savePicture: 'Save the result', saveFile: 'Save a list',
};
const CALL = /(\.)?\b([A-Za-z]+)\s*\(/gu, NAMED = /(?:\b(?:const|let|var)\s+|,\s*)?(?:\b([A-Za-z_$][\w$]*)\s*=\s*)?(?:await\s+)?\b[\w$]+\.one\(\s*(['"`])((?:(?!\2)[^\\\n$])+)\2\s*\)/gu;
const lastPart = (path: string): string => { const name = path.split('/').at(-1)!; return name.length > 40 ? `${name.slice(0, 39)}…` : name; };

export function programPlan(text: string): ProgramPlan {
  // The answer is one ```js block; words around it and notes in it are not the program.
  const code = (text.split(/```(?:js|javascript|ts|typescript)?[^\S\n]*\n/u)[1] ?? (text.includes('```') ? '' : text)).split('```')[0]!.replace(/(^|\s)\/\/.*$/gmu, '$1');
  const names = new Map<string, string>(), layers: string[] = [], direct = new Map<number, string>();
  for (const { 0: whole, 1: variable, 3: path, index } of code.matchAll(NAMED)) {
    if (variable) names.set(variable, path!);
    direct.set(index + whole.length, path!);
    if (layers.at(-1) !== path) layers.push(path!);
  }
  const steps = new Set<string>();
  for (const { 1: dot, 2: command, index } of code.matchAll(CALL)) {
    if (!dot) { if (Object.hasOwn(ALONE, command!)) steps.add(ALONE[command!]!); continue; }
    if (!Object.hasOwn(OF_A_LAYER, command!)) continue;
    const path = direct.get(index) ?? names.get(/[\w$]+$/u.exec(code.slice(Math.max(0, index - 60), index))?.[0] ?? '');
    steps.add(OF_A_LAYER[command!]!(path === undefined ? null : lastPart(path)));
  }
  return { steps: [...steps], layers };
}
