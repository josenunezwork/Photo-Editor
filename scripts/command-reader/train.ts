/**
 * Teaches the command reader of Ask from the sentences beside this file, and writes the weights the app loads.
 *   npx vite-node scripts/command-reader/train.ts            the same sentences give the same file, byte for byte
 *   … --check 3                                              holds back one sentence in five of every command (0 to 4: which one),
 *                                                            writes nothing, and prints how it reads those; the limits come from all five turns
 * Beside the sentences it learns from the way real people talk (`realFrames.txt`).
 * The two parts learn apart from each other, each in a process of its own.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PINNED_EDITOR_COMMANDS } from '@/lib/automation/recipe/editorCommandCatalogPin';
import { COMMAND_PHRASES, commandAliasTitle } from '@/lib/command/commandAliases';
import { searchPhraseKey, searchPhraseTargets } from '@/lib/command/searchWishes';
import { guessCommands, openCommandReader, readerPlaces, readerWords, type CommandReader, type ReaderPart } from '@/lib/command/learned/commandReader';
import { LIMITS } from '@/lib/command/learned/learnedCommands';
import { timesAsked } from './everyday';
import { packCommandReader } from './packCommandReader';
import { fillGaps, readRealFrames } from './realFrames';
import { readSentences, sameAction, type Said } from './sentences';

const PARTS = 2, PLACES = 16_384, WIDTH = 64, ROUNDS = 14, RATE = 0.5, CHANGED = 0.6, OTHER_WORD = 0.2, SWAP = 0.5, DROP = 0.4, WRAP = 0.2, QUIET = 3, SETTLED = 5;
const FILE = new URL('../../src/lib/command/learned/commandReader.bin', import.meta.url);
const option = (name: string): string | undefined => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1] ?? ''; };
const part = option('--part'), fold = option('--check');

let seed = 20_261_226 + Number(part ?? 0) * 7_919;
/** Always the same row of numbers between 0 and 1. */
function chance(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let mixed = Math.imul(seed ^ seed >>> 15, 1 | seed);
  mixed = mixed + Math.imul(mixed ^ mixed >>> 7, 61 | mixed) ^ mixed;
  return ((mixed ^ mixed >>> 14) >>> 0) / 4_294_967_296;
}
const pick = <T>(items: readonly T[]): T => items[Math.floor(chance() * items.length)]!;

const { taught, heldBack } = readSentences(fold === undefined ? undefined : Number(fold));
const names: Said[] = PINNED_EDITOR_COMMANDS.flatMap(({ id, title, group }) => [title, ...(COMMAND_PHRASES[commandAliasTitle(title)] ?? []),
  ...searchPhraseTargets(searchPhraseKey(group, title)).filter(({ place }) => place === 0).map(({ phrase }) => phrase)].map(text => ({ text, id: sameAction(id) })));

/**
 * What people say instead of a word: `word = another, a third`. A pair is not in the list when it turned the name of one command into
 * that of another ("color" and "tint"), or made more than one clear sentence in five read as another command.
 */
const otherWords = new Map(readFileSync(new URL('./otherWords.txt', import.meta.url), 'utf8').split('\n').filter(Boolean).map(line => {
  const [word, others] = line.split(' = ') as [string, string];
  return [word, others.split(', ')] as const;
}));
function withOtherWord(text: string): string {
  const words = text.toLowerCase().split(' '), known = words.flatMap((word, at) => otherWords.has(word) ? [at] : []);
  if (known.length === 0) return text;
  const at = pick(known);
  words[at] = pick(otherWords.get(words[at]!)!);
  return words.join(' ');
}

const KEYS: Readonly<Record<string, string>> = { q: 'wa', w: 'qes', e: 'wrd', r: 'etf', t: 'ryg', y: 'tuh', u: 'yij', i: 'uok', o: 'ipl', p: 'o', a: 'sqz', s: 'adw', d: 'sfe', f: 'dgr', g: 'fht', h: 'gjy', j: 'hku', k: 'jli', l: 'ko', z: 'xa', x: 'zcs', c: 'xvd', v: 'cbf', b: 'vng', n: 'bmh', m: 'n' };
const BEFORE = ['please', 'can you', 'could you', 'hi,', 'hello, could you please', 'i want to', 'i would like to', 'can i', 'now', 'ok', 'help me', 'would you mind', 'i need to', "let's", 'just', 'and', 'how about', 'is it possible to', 'do you think you could', 'excuse me,', 'then'];
const AFTER = ['please', 'thanks', 'thank you', 'pls', 'now', 'a bit', 'if you can', 'for me', 'again', 'for my website', 'for my shop', 'thank you very much', 'when you have a moment'];
const REASONS = ['because i want to show it to my boss', 'so i can post it later', 'for my shop', 'since the printer wants it like that', 'my mother asked for it', 'it is for a birthday card', 'because it looks strange like this', 'so that people can see it better', 'i need it for school',
  'my eyes hurt', 'it is really important to me', 'i have to send it today', 'for the front page of our newsletter', 'we want to hang it in the hallway', 'i am new to this', 'so the whole thing looks nicer', 'as it is for a client', 'my friend took this picture last summer'];
const OPENINGS = ['sorry to bother you, but', 'it would be great if you could', 'i think it would be nice to', 'good morning, i would like to', 'dear helper, please', 'i am trying to', 'if it is not too much trouble,', 'my question is, can you', 'would you be so kind and', 'maybe you can',
  'for this photo i want to', 'hey there, could you quickly', "i'd be grateful if you'd", "i'd be so happy if you could", 'i would appreciate it if you could', 'i would really appreciate it if you would', 'i wonder if you can', 'i wonder whether you could', 'would it be okay to', 'would it be possible to',
  'would it be alright if you', 'may i ask you to', 'might i ask you to', 'can i ask you to', 'would you be able to', 'are you able to', 'any chance you could', 'is there any way to', 'is there a way to', 'what i would like is to', 'what i need is to', 'my wish is to', 'when you get a chance, please',
  'when you have time, please', "i'm not good with computers,", 'i am new here,', 'i was hoping you could', 'i was wondering if you could', 'do you think we could', 'could we maybe', 'could you be so nice and', 'be so good and', 'the next thing i need is to', 'please, if you have time,', 'can you show me how to', 'i would love to',
  'i would love it if you could', 'you would do me a big favor if you could'];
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
  let said = chance() < OTHER_WORD ? withOtherWord(text) : text;
  if (chance() < 0.25) said = `${pick(BEFORE)} ${said}`; else if (chance() < WRAP) said = `${pick(OPENINGS)} ${said}`;
  if (chance() < WRAP) said = chance() < 0.7 ? `${said}, ${pick(REASONS)}` : `${pick(REASONS)}, ${said}`;
  if (chance() < 0.12) said = `${said} ${pick(AFTER)}`;
  if (chance() < SWAP) said = said.replace(/[a-z]+/gu, word => THINGS.has(word) && chance() < 0.7 ? pick(THING_LIST) : word);
  // Any amount will do; the few that name a command of their own ("90 degrees", "3:2", "75%") stay.
  if (chance() < SWAP) said = said.replace(/(?<![\d.:#])\d+(?![\d.:]| ?(?:by|x|×|to|\/) ?\d)/gu, number => /^(?:1|2|3|4|5|9|13|16|18|25|50|75|90|100|180|270)$/u.test(number) ? number : String(Math.max(6, Math.round(Number(number) * (0.5 + chance())))));
  const words = said.split(' ');
  if (words.length > 3 && chance() < 0.5) said = words.filter(() => chance() > 0.15).join(' ') || said;
  for (let slips = chance() < 0.3 ? 1 + Math.floor(chance() * 2) : 0; slips > 0; slips -= 1) said = slip(said);
  return said;
}

const ids = [...new Set([...taught, ...heldBack, ...names].map(({ id }) => id))].sort();
const frames = readRealFrames().filter(({ id }) => ids.includes(id));
const numberOf = new Map(ids.map((id, at) => [id, at]));

function train(salt: number): ReaderPart {
  const examples: Said[] = [...taught, ...names, ...frames], own = new Set(names), seen = new Map<Said, number>(frames.map(frame => [frame, frame.times]));
  // How often each sentence is seen in one round; what is no command counts more, since a wrong offer is worse than none.
  const times = examples.map(one => seen.get(one) ?? (own.has(one) || one.or ? 1 : one.id.startsWith('none.') ? QUIET : timesAsked(one.id)));
  const vectors = Float32Array.from({ length: PLACES * WIDTH }, () => (chance() - 0.5) * 0.6), pull = new Float32Array(PLACES);
  const answers = new Float32Array(ids.length * WIDTH), bias = new Float32Array(ids.length);
  // Adagrad: every number has its own step, which shrinks as it learns.
  const vectorsMoved = new Float32Array(vectors.length).fill(0.01), pullMoved = new Float32Array(PLACES).fill(0.01), answersMoved = new Float32Array(answers.length).fill(0.01), biasMoved = new Float32Array(ids.length).fill(0.01);
  // The middle of the last rounds is kept: where a single round ends is partly chance.
  const learned = [pull, vectors, answers, bias], middle = learned.map(table => new Float32Array(table.length));
  const mean = new Float32Array(WIDTH), back = new Float32Array(WIDTH), scores = new Float32Array(ids.length);
  for (let round = 0; round < ROUNDS; round += 1) {
    const rate = RATE * (1 - round / ROUNDS * 0.85);
    const order = examples.flatMap((_, at) => Array.from({ length: Math.floor(times[at]! + chance()) }, () => at));
    for (let at = order.length - 1; at > 0; at -= 1) { const other = Math.floor(chance() * (at + 1)); [order[at], order[other]] = [order[other]!, order[at]!]; }
    let loss = 0;
    for (const one of order) {
      const { text: said, id, or } = examples[one]!, text = seen.has(examples[one]!) ? fillGaps(said, pick) : said;
      const want = numberOf.get(id)!, other = or === undefined ? -1 : numberOf.get(or)!;
      // Some places are left out each time, so that no answer hangs on one word alone.
      const found = readerPlaces(readerWords(chance() < CHANGED ? changed(text) : text), PLACES, salt).filter(() => chance() >= DROP);
      if (found.length === 0) continue;
      mean.fill(0); back.fill(0);
      let all = 0;
      const weights = found.map(place => { const weight = Math.exp(pull[place]!); all += weight; return weight; });
      found.forEach((place, k) => { const weight = weights[k]!, start = place * WIDTH; for (let i = 0; i < WIDTH; i += 1) mean[i]! += weight * vectors[start + i]!; });
      for (let i = 0; i < WIDTH; i += 1) mean[i]! /= all;
      let top = -Infinity;
      for (let c = 0; c < ids.length; c += 1) {
        // Four sums side by side: half of the whole time goes here, and one sum would wait for itself at every step.
        let a = bias[c]!, b = 0, d = 0, e = 0;
        for (let i = 0, at = c * WIDTH; i < WIDTH; i += 4, at += 4) { a += answers[at]! * mean[i]!; b += answers[at + 1]! * mean[i + 1]!; d += answers[at + 2]! * mean[i + 2]!; e += answers[at + 3]! * mean[i + 3]!; }
        const score = a + b + d + e;
        scores[c] = score;
        if (score > top) top = score;
      }
      let sum = 0;
      for (let c = 0; c < ids.length; c += 1) { scores[c] = Math.exp(scores[c]! - top); sum += scores[c]!; }
      loss -= Math.log((scores[want]! + (other < 0 ? 0 : scores[other]!)) / sum + 1e-9);
      for (let c = 0; c < ids.length; c += 1) {
        const error = scores[c]! / sum - (c === want ? other < 0 ? 1 : 0.5 : c === other ? 0.5 : 0);
        // Too small to matter, and most of the work. This holds only while the whole certainty goes to the right answer: when a part of
        // it was spread over all answers, far-off commands were never pushed down, and more sentences made the reader worse.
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
        const share = weights[k]! / all, start = place * WIDTH;
        let along = 0;
        for (let i = 0; i < WIDTH; i += 1) {
          along += back[i]! * (vectors[start + i]! - mean[i]!);
          const slope = back[i]! * share;
          vectorsMoved[start + i]! += slope * slope; vectors[start + i]! -= rate * slope / Math.sqrt(vectorsMoved[start + i]!);
        }
        const slope = along * share;
        pullMoved[place]! += slope * slope; pull[place]! -= rate * 0.5 * slope / Math.sqrt(pullMoved[place]!);
      });
    }
    if (round >= ROUNDS - SETTLED) middle.forEach((table, k) => { const now = learned[k]!; for (let i = 0; i < table.length; i += 1) table[i]! += now[i]! / SETTLED; });
    console.log(`part ${salt + 1}, round ${round + 1}: ${(loss / order.length).toFixed(3)}`);
  }
  const [meanPull, meanVectors, meanAnswers, meanBias] = middle as [Float32Array, Float32Array, Float32Array, Float32Array];
  return { places: PLACES, width: WIDTH, pull: meanPull, vectors: meanVectors, answers: meanAnswers, bias: meanBias };
}

function report(reader: CommandReader): void {
  const guesses = heldBack.map(said => ({ said, guess: guessCommands(reader, said.text) }));
  const count = (of: typeof guesses, test: (one: (typeof guesses)[number]) => boolean) => `${(of.filter(test).length / Math.max(1, of.length) * 100).toFixed(1)}%`;
  const commands = guesses.filter(({ said }) => !said.id.startsWith('none.')), quiet = guesses.filter(({ said }) => said.id.startsWith('none.'));
  console.log(`held back: ${commands.length} for commands, first ${count(commands, ({ said, guess }) => guess[0]?.id === said.id)}, among three ${count(commands, ({ said, guess }) => guess.slice(0, 3).some(({ id }) => id === said.id))}; ${quiet.length} for none, quiet ${count(quiet, ({ guess }) => guess[0]?.id.startsWith('none.') === true)}`);
  for (const least of [0.5, 0.6, LIMITS.sure, 0.8, 0.9]) {
    const offered = guesses.filter(({ guess }) => !guess[0]!.id.startsWith('none.') && guess[0]!.share >= least);
    console.log(`  one button from ${least}: ${count(commands, ({ guess, said }) => guess[0]!.share >= least && guess[0]!.id === said.id)} of commands right, ${count(offered, ({ said, guess }) => said.id !== guess[0]!.id)} of ${offered.length} offers wrong, ${count(quiet, ({ guess }) => guess[0]!.share >= least && !guess[0]!.id.startsWith('none.'))} of none disturbed`);
  }
  const row = (guess: ReturnType<typeof guessCommands>) => guess.filter(({ id }) => !id.startsWith('none.')).slice(0, 3).filter(({ share }) => share >= LIMITS.each);
  const rows = guesses.filter(({ guess }) => guess.reduce((sum, { id, share }) => id.startsWith('none.') ? sum + share : sum, 0) <= LIMITS.quiet && guess[0]!.share < LIMITS.sure && row(guess).length > 1 && row(guess).reduce((sum, { share }) => sum + share, 0) >= LIMITS.together);
  console.log(`  a row of buttons: ${rows.length}, ${count(rows, ({ said, guess }) => row(guess).some(({ id }) => id === said.id))} with the right one among them`);
}

const TABLES = ['pull', 'bias', 'answers', 'vectors'] as const;
if (part !== undefined) {
  const tables = train(Number(part));
  for (const name of TABLES) writeFileSync(`${option('--into')}/${part}.${name}`, new Uint8Array(tables[name].buffer));
} else {
  console.log(`${taught.length} sentences, ${names.length} names, ${ids.length} answers`);
  const started = performance.now(), folder = mkdtempSync(join(tmpdir(), 'command-reader-'));
  try {
    await Promise.all(Array.from({ length: PARTS }, (_, salt) => new Promise<void>((done, failed) => {
      const learning = spawn('npx', ['vite-node', fileURLToPath(import.meta.url), '--part', String(salt), '--into', folder, ...(fold === undefined ? [] : ['--check', fold])], { stdio: 'inherit' });
      learning.on('error', failed);
      learning.on('exit', code => { if (code === 0) done(); else failed(new Error(`Part ${salt + 1} stopped with ${code}.`)); });
    })));
    const parts = Array.from({ length: PARTS }, (_, salt): ReaderPart => {
      const [pull, bias, answers, vectors] = TABLES.map(name => new Float32Array(new Uint8Array(readFileSync(`${folder}/${salt}.${name}`)).buffer)) as [Float32Array, Float32Array, Float32Array, Float32Array];
      return { places: PLACES, width: WIDTH, pull, bias, answers, vectors };
    });
    const packed = packCommandReader({ ids, parts });
    console.log(`${Math.round((performance.now() - started) / 1000)} s, ${packed.length} bytes`);
    if (fold === undefined) writeFileSync(option('--out') ?? FILE, packed); else report(openCommandReader(packed.buffer as ArrayBuffer));
  } finally { rmSync(folder, { recursive: true, force: true }); }
}
