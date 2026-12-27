/**
 * The exam of Ask's on-device reading: every sentence against what a careful person would expect.
 *   npx vite-node scripts/ask-exam/run.ts                 the table, by kind and by menu, and every sentence that failed
 *   … --file <path> --numbers-only                        another list in the same form; prints counts and nothing of its text
 *   … --first-button-only                             counts a second button as half an answer
 *   … --tables-only                                       without the learned reader, as before its file is there
 *   … --json <path>                                       also writes every result, to compare two runs
 * Development only: nothing in the app imports this folder. No browser, no network, no photo.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { editorCommandDescriptor } from '@/lib/automation/recipe/editorCommandExecution';
import { agentCommandParityDecisionV1 } from '@/lib/automation/agent/agentCommandParityDecisions';
import { openCommandReader } from '@/lib/command/learned/commandReader';
import { setCommandReader } from '@/lib/command/learned/learnedCommands';
import { askOutcome, type Outcome, type Step, type Values } from './ask.testkit';
import { readExamCommands } from './catalog.testkit';

type Want = Readonly<{ command?: string; values?: Values; steps?: readonly Want[]; any?: readonly Want[]; asks?: true; nothing?: true }>;
type Sentence = Readonly<{ say: string; kind: string; want: Want; after?: string }>;
/** `part`: the right command, but a value, a place or one of the jobs is lost. `wrong`: something nobody asked for. `none`: Ask found nothing. */
type Mark = 'right' | 'part' | 'wrong' | 'none';
const ORDER: readonly Mark[] = ['right', 'part', 'none', 'wrong'];

const option = (name: string): string | undefined => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1]; };
const numbersOnly = process.argv.includes('--numbers-only');
/** The stricter count: only the first button can be right, so a sentence with two jobs for two buttons never is. */
const firstButtonOnly = process.argv.includes('--first-button-only');

const COLORS: Readonly<Record<string, string>> = { white: 'ffffff', black: '000000', red: 'ff0000', blue: '0000ff', green: '00ff00', gray: '808080', orange: 'ffa500', yellow: 'ffff00' };
function sameValue(name: string, wanted: string | number, got: string | number | undefined): boolean {
  if (got === undefined) return false;
  if (typeof wanted === 'number') return Math.abs(Number(got) - wanted) <= (name === 'ratio' ? 0.01 : Math.max(0.1, Math.abs(wanted) * 0.02));
  const plain = (value: string | number) => String(value).toLowerCase().replace(/^#/u, '').trim();
  if (name !== 'color') return plain(got) === plain(wanted);
  const hex = COLORS[plain(wanted)] ?? plain(wanted), found = COLORS[plain(got)] ?? plain(got);
  const bytes = (value: string) => [0, 2, 4].map(at => Number.parseInt(value.slice(at, at + 2), 16));
  return /^[0-9a-f]{6}$/u.test(hex) && /^[0-9a-f]{6}$/u.test(found) ? bytes(hex).every((byte, at) => Math.abs(byte - bytes(found)[at]!) <= 100) : hex === found;
}
const sameValues = (want: Want, step: Step): boolean => Object.entries(want.values ?? {}).every(([name, value]) => sameValue(name, value, step.values[name]));
const choices = (want: Want): readonly Want[] => want.any?.flatMap(choices) ?? [want];

function mark(want: Want, outcome: Outcome): Mark {
  if (want.any) return want.any.map(one => mark(one, outcome)).sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b))[0]!;
  const { steps, offers, offered: carried } = outcome;
  const idle = steps.length === 0 && offers.length === 0;
  if (want.nothing) return idle ? 'right' : 'wrong';
  if (want.asks) return steps.length > 0 ? 'wrong' : outcome.asks || idle ? 'right' : 'part';
  if (idle) return 'none';
  const wanted = (want.steps ?? [want]).map(choices);
  const left = new Set(steps);
  let full = 0, some = 0, buttons = 0;
  for (const oneOf of wanted) {
    const hit = [...left].find(step => oneOf.some(one => step.does.includes(one.command!) && sameValues(one, step)))
      ?? [...left].find(step => oneOf.some(one => step.does.includes(one.command!)));
    // Two jobs that land on one operation ("lift the shadows, tame the highlights") are both in it.
    const shared = hit ?? steps.find(step => oneOf.some(one => step.does.includes(one.command!)));
    const offered = oneOf.find(one => offers.includes(one.command!));
    if (shared) { left.delete(shared); if (oneOf.some(one => shared.does.includes(one.command!) && sameValues(one, shared))) full += 1; else some += 1; }
    // Several jobs are several buttons, right when they stand in the order the jobs were said.
    else if (offered) {
      const at = firstButtonOnly ? 0 : buttons;
      if (offers[at] === offered.command && sameValues(offered, { does: [], values: carried[at]! })) full += 1; else some += 1;
      buttons += 1;
    }
  }
  if (left.size > 0) return 'wrong';
  if (full === wanted.length) return 'right';
  return full + some > 0 ? 'part' : 'wrong';
}

function groupBy<T>(items: readonly T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
  return groups;
}

const quiet = console.error;
console.error = () => undefined;
const commands = await readExamCommands();
console.error = quiet;
if (!process.argv.includes('--tables-only')) {
  const weights = readFileSync(option('--reader') ?? new URL('../../src/lib/command/learned/commandReader.bin', import.meta.url));
  setCommandReader(openCommandReader(new Uint8Array(weights).buffer));
}
const descriptors = commands.map(editorCommandDescriptor);
const byId = new Map(descriptors.map(entry => [entry.id, entry]));
const titled = groupBy(descriptors, entry => entry.title.toLowerCase());
/** Every command by its own name; commands that share a name are all right answers to it. */
const names: Sentence[] = descriptors.filter(entry => agentCommandParityDecisionV1(entry.id)?.tier !== 'manual-only')
  .map(entry => ({ say: entry.title, kind: 'name', want: { any: [{ command: entry.id }, ...titled.get(entry.title.toLowerCase())!.map(same => ({ command: same.id }))] } }));
const file = option('--file');
const written = JSON.parse(readFileSync(file ?? new URL('./sentences.json', import.meta.url), 'utf8')) as Sentence[];
const sentences = file ? written : [...names, ...written];

const leaves = (want: Want): readonly Want[] => [...(want.command ? [want] : []), ...(want.any ?? []).flatMap(leaves), ...(want.steps ?? []).flatMap(leaves)];
/** Layer opacity and blend are the assistant's own tool, not a menu command. */
const unknown = [...new Set(sentences.flatMap(sentence => leaves(sentence.want)).map(want => want.command!))].filter(id => !byId.has(id) && id !== 'set-layer-properties');
if (unknown.length > 0) console.log(numbersOnly ? `${unknown.length} commands in this list are not in the catalog.` : `Not in the catalog: ${unknown.join(', ')}`);

const results = sentences.map(sentence => {
  const outcome = askOutcome(commands, sentence.say, sentence.after);
  const id = leaves(sentence.want)[0]?.command;
  return { sentence, outcome, mark: mark(sentence.want, outcome), menu: id ? byId.get(id)?.group ?? 'Layer' : '(nothing may start)' };
});

function table(title: string, key: (result: (typeof results)[number]) => string): void {
  console.log(`\n${title.padEnd(24)}${['all', ...ORDER].map(head => head.padStart(7)).join('')}  right`);
  for (const [name, group] of [...groupBy(results, key), ['ALL', results] as const]) {
    const counts = ORDER.map(one => group.filter(result => result.mark === one).length);
    console.log(`${name.padEnd(24)}${[group.length, ...counts].map(count => String(count).padStart(7)).join('')}  ${Math.round(counts[0]! / group.length * 100)}%`);
  }
}
table('By kind', result => result.sentence.kind);
if (!numbersOnly) {
  table('By menu', result => result.menu);
  for (const bad of ['wrong', 'part', 'none'] as const) {
    console.log(`\n${bad}`);
    for (const { sentence, outcome } of results.filter(result => result.mark === bad)) {
      const said = sentence.after ? `${sentence.after} / ${sentence.say}` : sentence.say;
      const got = [...outcome.steps.map(step => `drafts ${step.does[0]?.replace('editor.', '')} ${JSON.stringify(step.values)}`), ...outcome.offers.map((id, at) => `offers ${id.replace('editor.', '')} ${JSON.stringify(outcome.offered[at])}`)].join(', ');
      console.log(`  [${sentence.kind}] ${said}  ->  ${got || (outcome.asks ? 'asks' : 'nothing')}  (wanted ${leaves(sentence.want).slice(0, 3).map(want => want.command!.replace('editor.', '')).join(' / ') || 'nothing'})`);
    }
  }
}
const json = option('--json');
if (json && !numbersOnly) writeFileSync(json, JSON.stringify(results, null, 1));
process.exit(0);
