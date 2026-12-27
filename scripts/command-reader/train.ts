/**
 * Teaches the command reader of Ask from the sentences beside this file, and writes the weights the app loads.
 *   npx vite-node scripts/command-reader/train.ts            the same sentences give the same file, byte for byte
 *   … --check                                                writes nothing, only prints how it reads the held-back sentences
 * One sentence in five of every command is held back: never trained on, only to measure and to set the thresholds.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { PINNED_EDITOR_COMMANDS } from '@/lib/automation/recipe/editorCommandCatalogPin';
import { COMMAND_PHRASES, commandAliasTitle } from '@/lib/command/commandAliases';
import { searchPhraseKey, searchPhraseTargets } from '@/lib/command/searchWishes';
import { guessCommands, openCommandReader, readerPlaces, readerWords, type CommandReader } from '@/lib/command/learned/commandReader';
import { packCommandReader } from './packCommandReader';

const setting = (name: string, value: number): number => Number(process.env[name] ?? value);
const PLACES = setting('PLACES', 16_384), WIDTH = setting('WIDTH', 48), ROUNDS = setting('ROUNDS', 12), RATE = setting('RATE', 0.5), TITLES = setting('TITLES', 1), CHANGED = setting('CHANGED', 0.6), SWAP = setting('SWAP', 0.5), RARE = setting('RARE', 0), DROP = setting('DROP', 0.5);
const FILE = new URL('../../src/lib/command/learned/commandReader.bin', import.meta.url);

/** Two commands for one and the same action: one answer, under the plainer title. */
const TWINS: Readonly<Record<string, string>> = {
  'editor.edit.step-backward': 'editor.edit.undo', 'editor.edit.step-forward': 'editor.edit.redo', 'editor.tool.transform': 'editor.edit.free-transform',
};
const sameAction = (id: string): string => TWINS[id] ?? id.replace(/^editor\.window\.focus-(.+)-panel$/u, 'editor.window.go-to-$1-panel');

let seed = 20_261_226;
/** Always the same row of numbers between 0 and 1. */
function chance(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let mixed = Math.imul(seed ^ seed >>> 15, 1 | seed);
  mixed = mixed + Math.imul(mixed ^ mixed >>> 7, 61 | mixed) ^ mixed;
  return ((mixed ^ mixed >>> 14) >>> 0) / 4_294_967_296;
}
const pick = <T>(items: readonly T[]): T => items[Math.floor(chance() * items.length)]!;

interface Said { readonly text: string; readonly id: string }
const taught: Said[] = [], heldBack: Said[] = [];
const folder = new URL('./sentences/', import.meta.url);
for (const name of readdirSync(folder).filter(name => name.endsWith('.txt')).sort()) {
  let id = '', count = 0;
  for (const line of readFileSync(new URL(name, folder), 'utf8').split('\n')) {
    if (line.startsWith('# ')) { id = line.slice(2).trim(); count = 0; } else if (line) { (count % 5 === 3 ? heldBack : taught).push({ text: line, id: sameAction(id) }); count += 1; }
  }
}
const names: Said[] = PINNED_EDITOR_COMMANDS.flatMap(({ id, title, group }) => [title, ...(COMMAND_PHRASES[commandAliasTitle(title)] ?? []),
  ...searchPhraseTargets(searchPhraseKey(group, title)).filter(({ place }) => place === 0).map(({ phrase }) => phrase)].map(text => ({ text, id: sameAction(id) })));

const KEYS: Readonly<Record<string, string>> = { q: 'wa', w: 'qes', e: 'wrd', r: 'etf', t: 'ryg', y: 'tuh', u: 'yij', i: 'uok', o: 'ipl', p: 'o', a: 'sqz', s: 'adw', d: 'sfe', f: 'dgr', g: 'fht', h: 'gjy', j: 'hku', k: 'jli', l: 'ko', z: 'xa', x: 'zcs', c: 'xvd', v: 'cbf', b: 'vng', n: 'bmh', m: 'n' };
const BEFORE = ['please', 'can you', 'could you', 'hi,', 'hello, could you please', 'i want to', 'i would like to', 'can i', 'now', 'ok', 'help me', 'would you mind', 'i need to', "let's", 'just', 'and', 'how about', 'is it possible to', 'do you think you could', 'excuse me,', 'then'];
const AFTER = ['please', 'thanks', 'thank you', 'pls', 'now', 'a bit', 'if you can', 'for me', 'again', 'for my website', 'thank you very much', 'when you have a moment'];
function slip(text: string): string {
  const at = 1 + Math.floor(chance() * Math.max(1, text.length - 2)), letter = text[at] ?? '';
  const kind = Math.floor(chance() * 5);
  if (kind === 0) return text.slice(0, at) + text.slice(at + 1);
  if (kind === 1) return text.slice(0, at) + (text[at + 1] ?? '') + letter + text.slice(at + 2);
  if (kind === 2) return text.slice(0, at) + letter + text.slice(at);
  if (kind === 3) return text.slice(0, at) + (KEYS[letter] ? pick([...KEYS[letter]]) : letter) + text.slice(at + 1);
  return text.replace(/ (?=\S+$)/u, '');
}
/** What is in people's photos: another one says the same wish, so the reader learns to look past them. */
const THINGS = new Set(('dog|cat|horse|bird|owl|kitten|puppy|cow|sheep|flower|rose|tulip|tree|leaf|grass|garden|lawn|forest|mountain|hill|river|lake|sea|ocean|beach|waterfall|snow|sand|rock|cloud|clouds|sunset|moon|street|road|bridge|house|church|roof|tower|castle|window|door|wall|fence|bench|chair|table|sofa|lamp|'
  + 'bed|kitchen|room|car|bike|bicycle|bus|train|boat|ship|plane|motorcycle|cake|cookie|bread|coffee|cup|mug|plate|soup|pizza|apple|lemon|cupcake|bottle|vase|bag|handbag|backpack|shoe|shoes|boots|hat|scarf|dress|shirt|jacket|sweater|ring|necklace|watch|bracelet|earrings|guitar|piano|book|candle|toy|teddy|ball|'
  + 'baby|bride|groom|boy|girl|man|woman|child|kid|kids|son|daughter|mom|mum|dad|grandma|grandpa|grandmother|grandfather|sister|brother|friend|wife|husband|aunt|uncle|cousin|teacher|family|wedding|birthday|party|concert|holiday|vacation|menu|flyer|poster|banner|postcard|invitation|brochure').split('|'));
const THING_LIST = [...THINGS];

/** The sentence as another person would have typed it. */
function changed(text: string): string {
  let said = text;
  if (chance() < 0.25) said = `${pick(BEFORE)} ${said}`;
  if (chance() < 0.12) said = `${said} ${pick(AFTER)}`;
  if (chance() < SWAP) said = said.replace(/[a-z]+/gu, word => THINGS.has(word) && chance() < 0.7 ? pick(THING_LIST) : word);
  const words = said.split(' ');
  if (words.length > 3 && chance() < 0.5) said = words.filter(() => chance() > 0.15).join(' ') || said;
  for (let slips = chance() < 0.3 ? 1 + Math.floor(chance() * 2) : 0; slips > 0; slips -= 1) said = slip(said);
  return said;
}

const ids = [...new Set([...taught, ...names].map(({ id }) => id))].sort();
const numberOf = new Map(ids.map((id, at) => [id, at]));

function train(examples: readonly Said[]): CommandReader {
  const vectors = Float32Array.from({ length: PLACES * WIDTH }, () => (chance() - 0.5) * 0.6), pull = new Float32Array(PLACES);
  const answers = new Float32Array(ids.length * WIDTH), bias = new Float32Array(ids.length);
  // Adagrad: every number has its own step, which shrinks as it learns.
  const vectorsMoved = new Float32Array(vectors.length).fill(0.01), pullMoved = new Float32Array(PLACES).fill(0.01), answersMoved = new Float32Array(answers.length).fill(0.01), biasMoved = new Float32Array(ids.length).fill(0.01);
  const mean = new Float32Array(WIDTH), back = new Float32Array(WIDTH), scores = new Float32Array(ids.length);
  // At the start a place counts by how few answers know it: "the" says little, "sepia" nearly everything.
  const known = Array.from({ length: PLACES }, () => new Set<string>());
  for (const { text, id } of examples) for (const place of readerPlaces(readerWords(text), PLACES)) known[place]!.add(id);
  known.forEach((of, place) => { pull[place] = RARE * (Math.log(ids.length / Math.max(1, of.size)) - 3); });
  const order = examples.map((_, at) => at);
  for (let round = 0; round < ROUNDS; round += 1) {
    const rate = RATE * (1 - round / ROUNDS * 0.85);
    for (let at = order.length - 1; at > 0; at -= 1) { const other = Math.floor(chance() * (at + 1)); [order[at], order[other]] = [order[other]!, order[at]!]; }
    let loss = 0;
    for (const one of order) {
      const { text, id } = examples[one]!;
      const want = numberOf.get(id)!;
      // Some places are left out each time, so that no answer hangs on one word alone.
      const found = readerPlaces(readerWords(chance() < CHANGED ? changed(text) : text), PLACES).filter(() => chance() >= DROP);
      if (found.length === 0) continue;
      mean.fill(0); back.fill(0);
      let all = 0;
      const weights = found.map(place => { const weight = Math.exp(pull[place]!); all += weight; return weight; });
      found.forEach((place, k) => { const weight = weights[k]!, start = place * WIDTH; for (let i = 0; i < WIDTH; i += 1) mean[i]! += weight * vectors[start + i]!; });
      for (let i = 0; i < WIDTH; i += 1) mean[i]! /= all;
      let top = -Infinity;
      for (let c = 0; c < ids.length; c += 1) { let score = bias[c]!; const start = c * WIDTH; for (let i = 0; i < WIDTH; i += 1) score += answers[start + i]! * mean[i]!; scores[c] = score; if (score > top) top = score; }
      let sum = 0;
      for (let c = 0; c < ids.length; c += 1) { scores[c] = Math.exp(scores[c]! - top); sum += scores[c]!; }
      loss -= Math.log(scores[want]! / sum + 1e-9);
      for (let c = 0; c < ids.length; c += 1) {
        // Part of the certainty is spread over all answers, so that a share stays an honest number.
        const error = scores[c]! / sum - (c === want ? 0.92 : 0) - 0.08 / ids.length;
        if (Math.abs(error) < 2e-4) continue;
        const start = c * WIDTH;
        biasMoved[c]! += error * error; bias[c]! -= rate * error / Math.sqrt(biasMoved[c]!);
        for (let i = 0; i < WIDTH; i += 1) {
          back[i]! += error * answers[start + i]!;
          const slope = error * mean[i]!;
          answersMoved[start + i]! += slope * slope; answers[start + i]! -= rate * slope / Math.sqrt(answersMoved[start + i]!);
        }
      }
      found.forEach((place, k) => {
        const part = weights[k]! / all, start = place * WIDTH;
        let along = 0;
        for (let i = 0; i < WIDTH; i += 1) {
          along += back[i]! * (vectors[start + i]! - mean[i]!);
          const slope = back[i]! * part;
          vectorsMoved[start + i]! += slope * slope; vectors[start + i]! -= rate * slope / Math.sqrt(vectorsMoved[start + i]!);
        }
        const slope = along * part;
        pullMoved[place]! += slope * slope; pull[place]! -= rate * 0.5 * slope / Math.sqrt(pullMoved[place]!);
      });
    }
    console.log(`round ${round + 1}: ${(loss / order.length).toFixed(3)}`);
  }
  return { ids, places: PLACES, width: WIDTH, pull, vectors, answers, bias };
}

function report(reader: CommandReader): void {
  const guesses = heldBack.map(said => ({ said, guess: guessCommands(reader, said.text) }));
  const count = (of: typeof guesses, test: (one: (typeof guesses)[number]) => boolean) => `${(of.filter(test).length / Math.max(1, of.length) * 100).toFixed(1)}%`;
  const commands = guesses.filter(({ said }) => !said.id.startsWith('none.')), quiet = guesses.filter(({ said }) => said.id.startsWith('none.'));
  console.log(`held back: ${commands.length} for commands, first ${count(commands, ({ said, guess }) => guess[0]?.id === said.id)}, among three ${count(commands, ({ said, guess }) => guess.slice(0, 3).some(({ id }) => id === said.id))}; ${quiet.length} for none, quiet ${count(quiet, ({ guess }) => guess[0]?.id.startsWith('none.') === true)}, same kind ${count(quiet, ({ said, guess }) => guess[0]?.id === said.id)}`);
  if (process.env.ERRORS) for (const { said, guess } of guesses) if (guess[0]!.id !== said.id) console.log(`E ${guess[0]!.share.toFixed(2)} ${said.id.replace('editor.', '')} -> ${guess.slice(0, 3).map(({ id, share }) => `${id.replace('editor.', '')} ${share.toFixed(2)}`).join(', ')} | ${said.text}`);
  for (const least of [0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8]) {
    const offered = guesses.filter(({ guess }) => !guess[0]!.id.startsWith('none.') && guess[0]!.share >= least);
    console.log(`  from ${least}: ${count(commands, ({ guess, said }) => guess[0]!.share >= least && guess[0]!.id === said.id)} of commands right, ${count(offered, ({ said, guess }) => said.id !== guess[0]!.id)} of ${offered.length} offers wrong, ${count(quiet, ({ guess }) => guess[0]!.share >= least && !guess[0]!.id.startsWith('none.'))} of none disturbed`);
  }
}

console.log(`${taught.length} sentences, ${names.length} names, ${ids.length} answers`);
const started = performance.now();
const learned = train([...taught, ...Array.from({ length: TITLES }, () => names).flat()]);
console.log(`${Math.round((performance.now() - started) / 1000)} s`);
if (process.env.PLAIN) report(learned);
const packed = packCommandReader(learned);
report(openCommandReader(packed.buffer as ArrayBuffer));
console.log(`${packed.length} bytes`);
const out = process.env.OUT;
if (!process.argv.includes('--check')) writeFileSync(out ?? FILE, packed);
