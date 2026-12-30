/** A hard wish, done freely: the model leads one conversation with the tools of the desk until it hands something over, or the money or the time that was agreed to is used up. */
import { NoAnswer } from '@/lib/automation/askChain/types';
import type { Doubt, Looked } from '@/lib/automation/askLook/look';
import { pairOf } from '@/lib/automation/askLook/pairs';
import { lookHere, type LookPort } from '@/lib/automation/askRoad/overLook';
import { askInLanes, eyesOf, type RoadEnd } from '@/lib/automation/askRoad/road';
import { findName } from '@/lib/automation/programBox/kit/folder';
import { isPicture } from '@/lib/automation/programBox/manyNames';
import type { ProgramBoxAnswer, ProgramBoxOutcome, ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import { resultName } from '@/lib/automation/programBox/fileNames';
import { isRecord } from '@/lib/guards';

import { Desk, type DeskJob, type DeskReply, type Shown } from './desk';
import { faultsIn } from './handOver';
import { callsIn, textIn, withoutOld, type DeskModel, type Said, type Talk, type Tool, type ToolCall, type Turn } from './talk';

export interface DeskLimits { /** Of the model, in dollars; pictures have a limit of their own (passes.ts). */ readonly usd: number; readonly ms: number }
export interface DeskTask extends DeskJob {
  readonly lists: string;
  readonly page: string;
  readonly model: DeskModel;
  readonly talk: Talk;
  readonly limits: DeskLimits;
  /** Who looks at what is handed over and did not make it: in the app away from the window. */
  readonly eyes?: LookPort;
  /** What the road before found and why it did not end well, in words. */
  readonly handed?: string;
  /** Each turn in a line, for a record. */
  readonly onTurn?: (line: string) => void;
  /** What could be handed out if somebody stopped now. */
  readonly onStands?: (stands: Omit<RoadEnd, 'memory'>) => void;
}
export interface DeskEnd extends RoadEnd { readonly usd: number; readonly turns: number; /** It did not finish by itself. */ readonly isCutOff: boolean }

const VIEW = { type: 'object', properties: { of: { type: 'string', description: 'A given photo or a kept picture, by its name.' }, at: { type: 'array', items: { type: 'number' }, description: 'Only this place, enlarged: [left, top, right, bottom] in its own pixels. Without it the whole.' }, against: { type: 'string', description: 'Another one of the same size, such as the given photo: shows that, this and what differs.' } }, required: ['of'] };
export const DESK_TOOLS: readonly Tool[] = [
  { name: 'run', description: 'Runs one JavaScript program over the photos and what is kept. It gives back what it printed, what it kept, or its mistake with the line.', input_schema: { type: 'object', properties: { program: { type: 'string', description: 'The body of an async function.' }, look: { type: 'array', items: VIEW, description: 'Views of what it kept, shown at once with the answer.' } }, required: ['program'] } },
  { name: 'look', description: 'Shows given photos and kept pictures, whole or a place enlarged, or two of them against each other.', input_schema: { type: 'object', properties: { views: { type: 'array', items: VIEW } }, required: ['views'] } },
  { name: 'finish', description: 'Hands the finished pictures to the owner and ends the work. Without pictures it says that it cannot be done.', input_schema: { type: 'object', properties: { pictures: { type: 'array', items: { type: 'object', properties: { kept: { type: 'string', description: 'The name it is kept under.' }, as: { type: 'string', description: 'The name of its file, with .jpg or .png; .png where it is see-through.' } }, required: ['kept', 'as'] } }, say: { type: 'string', description: 'One or two plain sentences to the owner: what was done.' }, open: { type: 'string', description: 'What is not right yet or uncertain, honestly. Empty when all is right.' } }, required: ['pictures', 'say'] } },
  { name: 'ask', description: 'Asks the owner one question that only they can answer, and ends the work until they do.', input_schema: { type: 'object', properties: { question: { type: 'string' } }, required: ['question'] } },
];

const said = (reply: DeskReply): Said[] => [...(reply.words ? [{ is: 'words', text: reply.words } as const] : []), ...reply.pictures.flatMap(({ pixels, shows }: Shown): Said[] => [{ is: 'words', text: shows }, { is: 'picture', pixels }])];
const MOST_TURNS = 80, EARLY = 0.7, LATE = 0.88, WORDLESS = 2;
/** What is not right goes back while so little of the money and time is used, and so often at most. */
const ROOM = 0.6, MOST_BACK = 3, MOST_NO = 2, MOST_LOOKED_AT = 4, MOST_CLOSE = 4;
/** What is not what they asked for weighs more than a bad place in it. */
const weightOf = ({ isMissed, place }: Doubt): number => (place && !isMissed ? 1 : 2);
const boxText = ({ bottom, left, right, top }: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }): string => `[${[left, top, right, bottom].map(Math.round).join(', ')}]`;
const own = (name: string, ending: string): string => `${name.replace(/\.[^.]+$/u, '')}.${ending}`;

export async function takeDesk(task: DeskTask): Promise<DeskEnd> {
  const { eyes = lookHere, files, handed = '', limits, lists, memory, model, onStands, onTurn, page, photo, signal, talk, wish } = task;
  // Whoever is asked by a photo tool or looks at the end is paid from the same money.
  const ask = askInLanes(async (one, stop) => { const got = await task.ports.ask(one, stop); usd += got.usd; return got; }, task.ports.asks), small = eyesOf(ask, signal), large = eyesOf(ask, signal, 'large');
  const desk = new Desk({ ...task, ports: { ...task.ports, ask } }), from = Date.now(), photos = files.filter(isPicture);
  let usd = 0, count = 0, turns: readonly Turn[] = [], backs = 0, noes = 0, isWarned = false, isLast = false, wordless = 0;
  /** All that was handed in to be finished, for the best of it. */
  const tried: { readonly outcome: ProgramBoxOutcome; readonly told: readonly Doubt[]; readonly weight: number }[] = [];
  const share = (): number => Math.max(usd / limits.usd, (Date.now() - from) / limits.ms);

  /** The kept pictures as files. */
  const resultsOf = (pictures: readonly { readonly kept: string; readonly as: string }[]): ProgramBoxResult[] => {
    const taken: string[] = [...files];
    return pictures.map(({ as, kept }): ProgramBoxResult => {
      const name = desk.pictures.has(kept) ? kept : kept.replace(/\.(?:png|jpe?g|webp|tiff?)$/iu, ''), one = desk.pictures.get(name), other = desk.others.get(kept);
      if (!one) { if (other) return other; throw new Error(`Nothing is kept as “${kept}”. Kept: ${desk.list()}.`); }
      let called = resultName(as) ?? own(photos[0] ?? 'picture', 'png');
      if (!/\.(?:png|jpe?g|webp|tiff?)$/iu.test(called)) called = own(called, 'png');
      for (let n = 1; findName(taken, called) !== undefined; n += 1) called = called.replace(/(?:-new(?:-\d+)?)?(\.[^.]+)$/u, `-new${n > 1 ? `-${n.toString()}` : ''}$1`);
      taken.push(called);
      const bytes = new Uint8Array(one.pixels.data);
      if (/\.jpe?g$/iu.test(called)) for (let at = 0; at < bytes.length; at += 4) { const a = bytes[at + 3]! / 255; if (a < 1) { for (let c = 0; c < 3; c += 1) bytes[at + c] = 255 - (255 - bytes[at + c]!) * a; bytes[at + 3] = 255; } }
      return { kind: 'picture', name: called, width: one.pixels.width, height: one.pixels.height, quality: null, ...(one.laid ? { laid: one.laid } : {}), bytes };
    });
  };
  const outcomeOf = (results: readonly ProgramBoxResult[], did: ProgramBoxAnswer['did'], say: string): ProgramBoxOutcome => ({ results, printed: '', answer: { did, say, value: null } });
  const endOf = (outcome: ProgramBoxOutcome, doubts: readonly Doubt[], isCutOff = false): DeskEnd => {
    const name = outcome.results.find(({ kind }) => kind === 'picture'), looks: Looked[] = name && name.kind === 'picture' && doubts.length ? [{ name: name.name, doubts, close: { places: [], isPair: false, ground: null } }] : [];
    return { program: desk.programs.join('\n\n// ---\n\n'), outcome, doubts: [], looks, memory, usd, turns: count, isCutOff };
  };
  /** What the model marked as the best so far. */
  const standing = (): DeskEnd | null => {
    const names = [...desk.pictures.keys()].filter((name) => /^result(?:$|[-_ ])/iu.test(name));
    if (!names.length) return null;
    const pictures = names.map((name) => { const of = name.replace(/^result[-_ ]?/iu, ''); return { kept: name, as: own(photos.find((one) => of !== '' && own(one, '').toLowerCase() === `${of.toLowerCase()}.`) ?? (of || (photos[0] ?? 'picture')), 'png') }; });
    return endOf(outcomeOf(resultsOf(pictures), 'done', 'This is the best state it had when the work was ended.'), [{ place: null, why: 'The work was ended before it was finished, so nobody has checked this state to its end.' }], true);
  };

  /** Hands over, or says once what a script found. */
  const finish = async (input: unknown): Promise<DeskReply | DeskEnd> => {
    const { open = '', pictures = [], say = '' } = isRecord(input) ? input : {}, wanted = (Array.isArray(pictures) ? pictures as unknown[] : []).flatMap((one) => (isRecord(one) && typeof one.kept === 'string' ? [{ kept: one.kept, as: typeof one.as === 'string' ? one.as : one.kept }] : [])), words = typeof say === 'string' ? say.trim() : '', left = typeof open === 'string' && !/^(?:none|nothing|no)?\.?$/iu.test(open.trim()) ? open.trim() : '';
    if (!wanted.length) {
      if (!isLast && desk.programs.length > 0 && noes < MOST_NO && share() < ROOM) { noes += 1; return { words: `Only ${Math.round(share() * 100).toString()} % of the money and time is used. If something is missing that only the owner has, use \`ask\`; if what they want written is not true, call finish again. But if only a command refused, it is not over: take the best outline or state there is and mend it, or do that part by hand, by color or along a line you read off enlarged views, in a different way than before.`, pictures: [], isError: true }; }
      return endOf(outcomeOf([], 'refuse', [words, left].filter(Boolean).join(' ') || 'It could not be done with what was given.'), []);
    }
    let results: ProgramBoxResult[];
    try { results = resultsOf(wanted); } catch (error) { return { words: (error as Error).message, pictures: [], isError: true }; }
    const unseen = wanted.filter(({ kept }) => desk.pictures.get(kept.replace(/\.(?:png|jpe?g|webp|tiff?)$/iu, ''))?.isSeen === false);
    if (unseen.length && !isLast) return { words: `Not handed over: nobody has looked at ${unseen.map(({ kept }) => kept).join(', ')} as it is now. Look at it whole and, in pieces, enlarged along the edge or place that was worked on.`, pictures: [], isError: true };
    const outcome = outcomeOf(results, 'done', words), { faults, finished, given } = await faultsIn(outcome, { wish, files, photo, lists, memory, compare: (...all) => eyes.compare(all, signal) }), never = faults.find((one) => one.never), canGoBack = !isLast && backs < MOST_BACK && share() < ROOM;
    const looked = never ? [] : await Promise.all(finished.slice(0, MOST_LOOKED_AT).map((one) => eyes.over({ wish, one, known: one.known, pictures: finished.length, given, canMend: false }, small, large, signal)));
    const seen = looked.flatMap(({ looked: { doubts, name } }) => (doubts ?? []).map((one) => ({ name, one }))), told: Doubt[] = [...faults.map(({ why }) => ({ place: null, why })), ...seen.map(({ one }) => one), ...(left ? [{ place: null, why: left }] : [])];
    onTurn?.(`  handed in: ${told.map(({ place, why }) => `${place ? `${boxText(place.box)} ` : ''}${why}`).join(' | ').slice(0, 900) || 'nothing found'}`);
    if (!never) tried.push({ outcome, told, weight: told.reduce((sum, one) => sum + weightOf(one), 0) });
    if (told.length && canGoBack) {
      backs += 1;
      const close = seen.flatMap(({ name, one: { place, why } }) => (place ? [{ pixels: pairOf(place), shows: `${name}, inside ${boxText(place.box)}: ${why}` }] : [])).slice(0, MOST_CLOSE);
      return { pictures: close, isError: true, words: `Not handed over yet.${faults.length ? `\nA program checked it:\n${faults.map(({ why }) => `- ${why}`).join('\n')}` : ''}${seen.length ? `\nSomebody who did not make it looked at it, whole and close, and says the owner would send it back:\n${seen.map(({ name, one: { hint, place, why } }) => `- ${name}${place ? `, inside ${boxText(place.box)}` : ''}: ${why}${hint ? ` ${hint}` : ''}`).join('\n')}` : ''}${left ? `\nAnd you say yourself: ${left}` : ''}\nThere is money and time left. Look at these places yourself, enlarged. What is true, mend there and nowhere else, starting from this state; when that failed before, take another way. What is not true, or just what they asked for, leave, and call finish again.` };
    }
    if (!tried.length) return endOf(outcomeOf([], 'refuse', `It was not done, and your photo is as it was. ${never!.why}`), []);
    // A mend can make it worse: the one with the least against it goes out, and of two alike the later one.
    const best = tried.reduce((one, other) => (other.weight <= one.weight ? other : one));
    return endOf(best.outcome, best.told);
  };

  const doCall = async ({ input, name }: ToolCall): Promise<DeskReply | DeskEnd> => {
    if (isLast && name !== 'finish') return { words: 'Nothing is left for that. Call finish now with the best you have, and say in `open` what is not right.', pictures: [], isError: true };
    const given = isRecord(input) ? input : {};
    if (name === 'run') {
      if (typeof given.program !== 'string' || !given.program.trim()) return { words: 'run needs a program.', pictures: [], isError: true };
      const ran = await desk.run(given.program), views = Array.isArray(given.look) && given.look.length ? await desk.look(given.look) : null;
      onStands?.(standing() ?? endOf(outcomeOf([], 'refuse', ''), []));
      return views ? { ...ran, words: [ran.words, views.words].filter(Boolean).join('\n'), pictures: views.pictures } : ran;
    }
    if (name === 'look') return desk.look(given.views ?? given);
    if (name === 'finish') return finish(given);
    if (name === 'ask' && typeof given.question === 'string' && given.question.trim()) return endOf(outcomeOf([], 'ask', given.question.trim()), []);
    return { words: `There is no tool “${name}”.`, pictures: [], isError: true };
  };

  const first = await desk.first();
  turns = [{ by: 'desk', replies: [], said: [
    ...first.flatMap(({ pixels, shows }): Said[] => [{ is: 'words', text: shows }, { is: 'picture', pixels }]),
    { is: 'words', text: [`Given: ${files.join(', ')}.${photos.length > first.length ? ` Only ${first.length.toString()} are shown here.` : ''}`, lists ? `The lists among them:\n${lists}` : '', handed ? `Somebody tried it with one program before you, and it did not end well. What they found:\n${handed}` : '', `You have about ${Math.max(1, Math.round(limits.ms / 60_000)).toString()} minutes.`, `The owner's words: ${wish}`].filter(Boolean).join('\n\n') },
  ] }];
  while (count < MOST_TURNS) {
    signal.throwIfAborted();
    turns = withoutOld(turns);
    let answer;
    // Without an answer the best state is handed out, as when the money ends.
    try { answer = await talk({ page, tools: DESK_TOOLS, turns, model }, signal); }
    catch (error) { if (signal.aborted || !(error instanceof NoAnswer)) throw error; onTurn?.(`no answer: ${error.message}`); const best = standing(); if (!best) throw error; return best; }
    count += 1; usd += answer.usd;
    const calls = callsIn(answer.blocks), text = textIn(answer.blocks);
    onTurn?.(`turn ${count.toString()} ($${usd.toFixed(4)}): ${text.replace(/\s+/gu, ' ').slice(0, 400)}${calls.map(({ input, name }) => ` [${name} ${JSON.stringify(input).slice(0, name === 'run' ? 160 : 400)}]`).join('')}`);
    if (!calls.length) {
      wordless += 1;
      if (wordless > WORDLESS) break;
      turns = [...turns, ...(answer.blocks.length ? [{ by: 'model', blocks: answer.blocks } as const] : []), { by: 'desk', replies: [], said: [{ is: 'words', text: answer.isCut ? 'That was too long and broke off. Do less in one step.' : 'The owner sees nothing of this. Go on with a tool: `finish` ends the work.' }] }];
      continue;
    }
    wordless = 0;
    const replies: { id: string; isError: boolean; said: readonly Said[] }[] = [];
    for (const call of calls) {
      const reply = answer.isCut && call === calls.at(-1) && call.name === 'run' ? { words: 'That program was too long and broke off, so it was not run. Do less in one step.', pictures: [], isError: true as const } : await doCall(call);
      if ('outcome' in reply) return reply;
      onTurn?.(`  ${call.name}: ${reply.words.replace(/\s+/gu, ' ').slice(0, 500)}`);
      replies.push({ id: call.id, isError: reply.isError === true, said: said(reply) });
    }
    if (isLast) break;
    const used = share(), note = used >= LATE ? 'The money or the time is nearly used up. Call finish now with the best you have, and say in `open` what is not right.' : used >= EARLY && !isWarned ? `About ${Math.round(used * 100).toString()} % of the money or time is used. Bring it to an end: mend only what the owner would send back.` : '';
    if (used >= LATE) isLast = true; else if (note) isWarned = true;
    turns = [...turns, { by: 'model', blocks: answer.blocks }, { by: 'desk', replies, said: note ? [{ is: 'words', text: note }] : [] }];
  }
  return standing() ?? endOf(outcomeOf([], 'refuse', 'It did not come to a good end in the time and for the money that was agreed to, so your photo is as it was.'), [], true);
}
