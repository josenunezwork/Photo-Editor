/** `npm run ask -- python`: a wish done by one Python program that Claude writes and that runs in stages in the desk's lock on this Mac (pydesk/oneGo.ts). */
import { mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

import { NoAnswer, type ModelAsk } from '@/lib/automation/askChain/types';
import { AGREED } from '@/lib/automation/askRoad/passes';
import { openStrongest, type Strongest } from '@/lib/automation/askDesk/whoLeads';
import { moneyText } from '@/lib/automation/askFace/moneyText';
import { ASK_WAY_COPY } from '@/lib/automation/askWay/askWay';
import { SIGN_IN_COPY, unlessPlan } from '@/lib/automation/askWay/signIn';
import { WriterError } from '@/lib/automation/program/writeProgram';
import { gearOf } from '@/lib/automation/program/writerGears';
import { oneLine } from '@/lib/automation/programBox/fileNames';
import { addedBy } from '@/lib/automation/provider/whatCommandsAdd';
import { countNoun } from '@/lib/shell/copyFormat';

import { apiAddress, WishPurse } from '../../../scripts/claudeKey/claudeByKey';
import { loadHandImage } from '../../../scripts/hand/io';
import { MAX_PICTURE_BOUND_USD, MIN_PICTURE_BOUND_USD, newCompletePartsGateState } from '../askHarness/pyDeskCompleteParts';
import { loadWriters } from '../pydesk/anewPicture';
import { deskCode, deskEnv, lacksDesk } from '../pydesk/lockedPython';
import type { LadderRan } from '../pydesk/ladder';
import { goInOneGo } from '../pydesk/oneGo';
import { saidChanged, saidStayed, takeSaved } from '../pydesk/forPerson';
import { handedBy, programText } from '../pydesk/ownProgram';
import { LAYERED_FILE } from '../pydesk/layeredFile';
import { copyWithoutNotes } from '../pydesk/photoWithoutNotes';
import type { Unchecked } from '../pydesk/pyDesk';
import type { AskModel } from '../pydesk/resultEye';
import { goTwice, TriesLate, twiceNotice, type TwoTries } from '../pydesk/twoTries';
import { troubleText, type Asker, type Trouble } from './askAskers';
import { MOST_PHOTOS, openOut, photosIn, tellPassed } from './askFiles';
import { beginRecord, bindFolder, boundTo, clearUnchecked, layOut, layUnchecked, lockOut, openDesk, recordIn, refuseBusy, saidUnchecked, typedAs, wholeIn } from './askHandOver';
import type { Counts, Hands } from './askHands';
import { ladderOf } from './askLadder';
import { agreed, ceilingOf } from './askMoney';
import { terminalPictureConsent } from './askPictureRoad';
import { forModel, namesPlace, type Own } from './askPlain';
import { DESK_TAKES, EXCEL, readableFiles } from './askReadable';
import { HIDDEN } from './askRecord';
import { Sentence, type Asked } from './askWords';

const STOPPED = 'Stopped.', TOO_LONG = 'It took longer than 20 minutes, so it was stopped. Ask for less at once.', RUN_MS = 20 * 60_000, PRICE = { aboutUsd: 0.1, mostUsd: 0.6 }, COMPLETE_MOST_USD = Math.round((PRICE.mostUsd + AGREED.pictures * MAX_PICTURE_BOUND_USD) * 100) / 100, WORDS = /\.(?:csv|tsv|txt|json|md)$/iu, MOST_WORDS_FILE = 256 * 1024, OTHER = 'other try';

/** The desk's questions, asked as every question of this command is: words and pictures in the order they are said. `lead` writes on a plan: it made the fewest wrong pictures of all that were tried. */
export function askedOver({ ask }: Pick<Asker, 'ask'>, writer: ModelAsk['model'], looker: ModelAsk['model'] = 'small'): AskModel {
  return async ({ page, said, to }, signal) => {
    const files = said.flatMap((one) => (typeof one === 'string' ? [] : [one.jpeg]));
    let n = 0;
    const words = said.map((one) => (typeof one === 'string' ? one : `[picture ${(n += 1).toString()}]`)).join('\n');
    const pictures = files.map((file) => { const { data, height, width } = loadHandImage(file).photo; return { width, height, data: data as Uint8ClampedArray<ArrayBuffer> }; });
    return ask({ for: 'desk', isLook: true, model: to === 'writer' ? writer : looker, page, words, pictures }, signal);
  };
}

/** Where the strongest model gives no answer the usual one goes on for the rest of the run, as with any other wish (askRun.ts). */
const orUsual = (ask: Asker['ask'], { isGone, onGone }: Strongest): Asker['ask'] => async (one, signal) => {
  if (one.model !== 'lead') return ask(one, signal);
  if (!isGone()) try { return await ask(one, signal); } catch (error) {
    if (signal.aborted || !(error instanceof NoAnswer)) throw error;
    onGone(new WriterError('why' in error && error.why === 'plan-used-up' ? 'plan-used-up' : 'failed'));
  }
  return ask({ ...one, model: 'large' }, signal);
};

/** Nothing of this Mac goes along but what was named in the question before. */
const withoutMac = (asker: Asker, own: Own & { readonly answers: string[] }): Asker => ({ ...asker, ask: async (one, signal) => { const answer = await asker.ask({ ...one, words: forModel(one.words, own) }, signal); own.answers.push(answer.text); return answer; } });
/** Where the Python itself lies: a program can print that, too. */
const deskPlaces = (): readonly string[] => [deskEnv(), dirname(dirname(realpathSync(join(deskEnv(), 'bin/python')))), deskCode()];
const listed = (names: readonly string[]): string => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}` : names.join(''));

export async function askPython(asked: Extract<Asked, { is: 'python' }>, { cutterAhead, deskTools, here, paidBy, savedWay, signal: stop, terminal, told, wayTrouble, ...hands }: Hands): Promise<Counts> {
  const folders: string[] = [], words: { name: string; text: string }[] = [], own = { answers: [], folders, texts: words, wish: asked.wish }, askerFor: Hands['askerFor'] = (...how) => withoutMac(hands.askerFor(...how), own), relayAsker: Hands['relayAsker'] = (...how) => withoutMac(hands.relayAsker(...how), own);
  const googleAsker: Hands['googleAsker'] = hands.googleAsker ? (...how) => withoutMac(hands.googleAsker!(...how), own) : undefined;
  const agyAsker: Hands['agyAsker'] = hands.agyAsker ? (at) => withoutMac(hands.agyAsker!(at), own) : undefined;
  const { redo, relay, twice } = asked, way = asked.way ?? savedWay(), isOverCommand = Boolean(asked.ladder) || (!relay && way === 'plan'), signIn = isOverCommand ? await paidBy() : null;
  const ladder = asked.ladder ? ladderOf({ ...asked.ladder, signIn, wish: asked.wish }, relay, { askerFor, relayAsker, wayTrouble, ...(hands.hasGoogleKey ? { hasGoogleKey: hands.hasGoogleKey } : {}), ...(googleAsker ? { googleAsker } : {}), ...(hands.hasAgyCommand ? { hasAgyCommand: hands.hasAgyCommand } : {}), ...(hands.hasAgySandbox ? { hasAgySandbox: hands.hasAgySandbox } : {}), ...(agyAsker ? { agyAsker } : {}) }) : null, trouble = lacksDesk() ?? (ladder ? ladder.trouble : relay ? null : wayTrouble(way));
  if (trouble) throw new Sentence(trouble);
  try { if (relay) apiAddress({ GIMPSHOP_CLAUDE_API: relay }); } catch { throw new Sentence('After --relay comes an address on this computer, like http://127.0.0.1:8080.'); }
  if (twice && signIn !== 'plan') throw new Sentence('--twice goes over your Claude plan only: anywhere else the smaller model would choose, and it does not tell the better of two results surely enough.');
  const from = resolve(here, asked.given), given = photosIn(from, MOST_PHOTOS, undefined, DESK_TAKES), out = openOut(resolve(here, asked.out), given);
  folders.push(recordIn(out), out, given.folder, ...deskPlaces());
  await refuseBusy(out);
  boundTo(out, from, { isNew: true });
  const isComplete = asked.complete === true, isAgy = asked.ladder?.helium === 'agy', maxWishUsd = isComplete && !isAgy ? COMPLETE_MOST_USD : PRICE.mostUsd;
  const mostUsd = ceilingOf(maxWishUsd, asked), to = ladder ? ladder.to : relay ? `the relay at ${relay}` : 'Claude', cost = ladder ? ladder.cost(mostUsd) : relay ? `The relay is asked for at most ${moneyText(mostUsd)}.` : way === 'key' ? ASK_WAY_COPY.usesKey({ aboutUsd: Math.min(PRICE.aboutUsd, mostUsd), mostUsd }) : signIn !== 'plan' ? SIGN_IN_COPY.pays[unlessPlan(signIn)] : `Uses your Claude plan, and more of it than usual: ${gearOf('claude').next!.name} writes the program. ${SIGN_IN_COPY.pastPlan}`;
  const maxCompletePics = Math.min(AGREED.pictures, Math.floor((mostUsd + 1e-9) / MIN_PICTURE_BOUND_USD));
  const completeNote = !isComplete
    ? ''
    : isAgy
      ? ' With --complete and --helium agy: Antigravity for made pictures runs only through the desktop engine, not standalone CLI, so nothing is sent for completion and hidden areas stay clear.'
      : maxCompletePics > 0
        ? ` With --complete, hidden areas of up to ${countNoun(maxCompletePics, 'picture')} (full-size crops of hidden pieces, or the photo for the ground) may go to Google (Gemini), held within the same ${moneyText(mostUsd)} ceiling (at most ${moneyText(MAX_PICTURE_BOUND_USD)} a picture).`
        : ` With --complete, Google (Gemini) made pictures need at least ${moneyText(MIN_PICTURE_BOUND_USD)} a picture, so nothing can be sent for completion within the ${moneyText(mostUsd)} ceiling.`;
  const desk = await openDesk(), leave = (error: unknown): never => { rmSync(desk, { recursive: true, force: true }); throw error; }, lists = given.left.filter((name) => WORDS.test(name) || EXCEL.test(name));
  const read = await readableFiles([...given.names, ...lists].map((name) => join(given.folder, name)), join(desk, 'read'), stop).catch(leave), ready = read.files.flatMap(({ from, path }) => (path === null ? [] : [{ from, path, name: oneLine(basename(from)) }])), isPhoto = ({ from }: { readonly from: string }): boolean => given.names.includes(basename(from));
  for (const one of read.said) told.say(one);
  tellPassed(given, told);
  const texts = ready.filter((one) => !isPhoto(one) && statSync(one.path).size <= MOST_WORDS_FILE), others = [...given.left.filter((name) => !lists.includes(name)).map(oneLine), ...ready.filter((one) => !isPhoto(one) && !texts.includes(one)).map(({ name }) => name)], photos: string[] = [], withNotes: string[] = [];
  mkdirSync(join(desk, 'given'));
  for (const { from: own, name, path } of ready.filter(isPhoto)) {
    // What the app made readable holds no notes any more.
    if (path !== own) { photos.push(path); continue; }
    const copy = join(desk, 'given', basename(own));
    if (!await copyWithoutNotes(path, copy).catch(leave)) withNotes.push(LAYERED_FILE.test(name) ? `the smart objects of ${name}` : name);
    photos.push(copy);
  }
  if (!photos.length) leave(new Sentence(`None of the ${given.names.every((name) => LAYERED_FILE.test(name)) ? 'layered files' : 'photos'} in ${given.folder} can be read.`));
  // As the program and the questions know them: a list in Excel has become a CSV.
  words.push(...texts.map(({ path }) => ({ name: basename(path), text: readFileSync(path, 'utf8') })));
  if (others.length) told.say(`Left out: ${others.join(', ')}. This takes photos, SVG drawings, layered files (.psd, .psb), and lists and other files of words up to ${MOST_WORDS_FILE / 1024} KB.`);
  const logos = photos.filter((path) => DESK_TAKES.beside.test(path)).length, layered = photos.filter((path) => LAYERED_FILE.test(path)).map((path) => oneLine(basename(path))), kinds = ([[photos.length - logos - layered.length, 'photo'], [layered.length, 'layered file'], [logos, 'SVG drawing']] as const).filter(([many]) => many > 0), counted = listed(kinds.map(([many, what]) => countNoun(many, what))), shown = listed(kinds.map(([many, what]) => `the ${what}${many === 1 ? '' : 's'}`));
  const placed = texts.filter((_, n) => namesPlace(words[n]!.text)).map(({ name }) => name), notes = withNotes.length ? ` Notes inside ${listed(withNotes)}, such as the place, the date or a name, cannot be taken out and can go along.` : '';
  await agreed(`${counted}. This goes to ${to}: your words, the names of the files${texts.length ? `, what stands in ${listed(texts.map(({ name }) => name))}` : ''}${layered.length ? `, the names of the layers in ${listed(layered)} and the words in them` : ''}, small pictures and close-ups of ${shown} and of what is made, and what the program reads in the files and reports back. What a photo${layered.length ? ' or a layered file' : ' file'} notes of the place, the date, names and the camera is taken out before.${notes} Paths of your folders are cut out of what the program reports where they are recognized; one that is written in an unusual way can go along.${namesPlace(asked.wish) ? ' Your words name a folder of this Mac; it goes as you wrote it.' : ''}${placed.length ? ` ${listed(placed)} ${placed.length === 1 ? 'names a folder of this Mac; it goes as it is' : 'name folders of this Mac; they go as they are'} written.` : ''}${isOverCommand ? ` ${addedBy('claude')!}` : ''} ${cost}${completeNote}${twice ? ` ${await twiceNotice()}` : ''}`, asked, terminal, told, !isOverCommand || signIn === 'plan').catch(leave);

  const release = await lockOut(out).catch(leave), late = AbortSignal.timeout(RUN_MS), ahead = new AbortController(), laidIn = { photos, texts: texts.map(({ path }) => path) }, began = Date.now();
  cutterAhead?.(AbortSignal.any([stop, late, ahead.signal]));
  try {
    // A run that has just ended may have laid something there.
    const was = boundTo(out, from, { isNew: true })?.laid ?? [], folder = beginRecord(out, from, was);
    // One purse and one picture-gate state for the whole wish: writer and pictures share one cap in both directions, holds included.
    const purse = new WishPurse(mostUsd), pictureState = newCompletePartsGateState();
    const climb = ladder?.open(mostUsd, desk, askedOver, { photos: photos.length, signal: AbortSignal.any([stop, late]), purse }) ?? null, spent = (): string => `${relay && !climb ? `The relay's answers would have cost ${moneyText(asker.usd())}.` : asker.cost()}${pictureState.spentUsd > 0 ? ` Pictures cost ${moneyText(pictureState.spentUsd)}.` : ''}`;
    const asker = climb ?? (relay ? relayAsker(relay, mostUsd, desk, 'medium', purse) : askerFor(way, mostUsd, desk, signIn, 'medium', purse));
    let ran: Omit<LadderRan, 'ladder'>, two: TwoTries | null = null;
    void loadWriters().catch(() => undefined);
    let isCapTold = false;
    const pictureRoad = hands.pictureRoad
      ? await hands.pictureRoad({
        folder: join(out, HIDDEN, 'pictures'),
        capUsd: mostUsd,
        maxPictures: isComplete ? maxCompletePics : AGREED.pictures,
        purse,
        state: pictureState,
        remainingUsd: () => Math.max(0, Math.min(purse.leftUsd, mostUsd - asker.usd() - pictureState.spentUsd - pictureState.heldUsd)),
        isAgyRequested: isAgy,
        agree: terminalPictureConsent(asked, terminal, told),
        onCapStop: () => {
          if (isComplete || isCapTold) return;
          isCapTold = true;
          told.say(`Hidden areas were not completed: this wish may cost at most ${moneyText(mostUsd)} in all, and up to ${moneyText(MAX_PICTURE_BOUND_USD)} of it has to be free for each made picture. To allow it, run it again with --complete${terminal ? '' : ', --yes'} and --most DOLLARS, up to ${COMPLETE_MOST_USD.toFixed(2)}.`);
        },
      })
      : undefined;
    try {
      const run = { ...(redo ? { redoFor: redo } : {}), wish: asked.wish, ...laidIn, folder, tools: await deskTools(join(out, HIDDEN, 'cuts'), pictureRoad), signal: AbortSignal.any([stop, late]), onStep: (step: string) => { told.say(step); } };
      const ask = signIn === 'plan' ? askedOver({ ask: orUsual((asker as Asker).ask, openStrongest((words) => { told.say(words); })) }, 'lead') : askedOver(asker as Asker, 'large');
      // Two tries count the time of each by themselves, so that one that is done is never lost to the other: they get the person's Stop alone.
      ran = climb ? await climb.go(run) : twice ? two = await goTwice({ ...run, signal: stop, ask }) : { ...await goInOneGo({ ...run, ask }), folder };
    } catch (error) {
      told.say(spent());
      const failed = asker.trouble() ?? (error instanceof NoAnswer && 'why' in error ? error.why as Trouble : null);
      throw stop.aborted ? new Sentence(STOPPED) : (twice ? error instanceof TriesLate : late.aborted) ? new Sentence(TOO_LONG) : failed === 'limit' && mostUsd < maxWishUsd ? new Sentence(`This would have cost more than --most allows, so it was stopped. Run it again with a higher --most, up to ${maxWishUsd.toFixed(2)}.`) : failed ? new Sentence(troubleText(failed, PRICE)) : error;
    } finally { await pictureRoad?.close?.(); }
    const { question = null, small, unchecked = null } = ran.end as { readonly question?: string | null; readonly small?: string; readonly unchecked?: Unchecked }, { end: { doubts, end: found, files, note, remarks = [] }, record: { answers, program, ran: stages, redos, unread = [] } } = ran, isMade = files.length > 0;
    // A mend that was cut off may have written over what the program saved beside its result.
    const isStraight = stages.length === program.length && !(ran.end.isCutOff && answers.some(({ about }) => about === 'redo'));
    if (isMade && stop.aborted) told.say('What was made is written out now. Ctrl-C once more ends this at once.');
    const handed = isMade ? await (async () => { const tools = await deskTools(join(out, HIDDEN, 'cuts')); return handedBy({ folder: ran.folder, given: [...laidIn.photos, ...laidIn.texts], tools, signal: stop }, { program, files, note, isStraight }).finally(() => tools.close()); })() : { files: [], beside: [], stayed: [], changed: [], work: ran.folder, isPart: false };
    // Whatever was found of it: where no file of it can go to the person, nothing was made for them.
    const end = isMade && !handed.files.length ? 'refused' : found, isLaid = handed.files.length + handed.beside.length > 0;
    const otherFrom = two?.other && isLaid ? join(two.other.folder, 'handed') : null, other = otherFrom ? await takeSaved(two!.other!.files.map((path) => [path, basename(path)] as const), otherFrom) : null, others = (other?.taken ?? []).map((name) => ({ name: join(OTHER, name), path: join(otherFrom!, name) }));
    // Nobody has finished checking these, and an earlier run may have laid out checked ones.
    const replaced = isLaid && (stop.aborted || ran.end.isCutOff) ? wholeIn(out, was) : [];
    if (isLaid) clearUnchecked(out);
    const lies = !isLaid && unchecked ? layUnchecked(out, unchecked) : null, laid = isLaid ? layOut(out, [...handed.files, ...handed.beside, ...others], was) : was, names = isLaid ? laid.slice(0, laid.length - others.length).map(({ name }) => name) : [], beside = others.length ? dirname(laid.at(-1)!.name) : null, unseen = names.slice(handed.files.length);
    if (isLaid) bindFolder(out, from, laid);
    for (const name of names.slice(0, handed.files.length)) told.say(`Saved: ${join(out, name)}`);
    for (const name of unseen) told.say(`Saved with it, and looked at by nobody: ${join(out, name)}`);
    if (laid !== was && replaced.length) told.say(`These replaced the files of an earlier run, and those lie whole in ${listed(replaced)}`);
    if (handed.changed.length) told.say(saidChanged(handed.changed));
    if (handed.stayed.length) told.say(saidStayed(handed.stayed, handed.work));
    if (handed.isPart) told.say('What else its program saved could not be made once more, so that is not handed over.');
    for (const one of two?.said ?? []) told.say(one);
    if (beside) told.say(`The other result, to look at: ${join(out, beside)}`);
    if (other?.changed.length) told.say(`Of the other result. ${saidChanged(other.changed)}`);
    if (other?.stayed.length) told.say(`Of the other result. ${saidStayed(other.stayed, two!.other!.folder)}`);
    for (const name of unread) told.say(`${oneLine(name)} cannot be read, so nothing was held against it.`);
    if (note && question === null) told.say(note);
    told.say(end === 'done' ? (small ? 'Done: nothing was found against it at a normal look.' : 'Done: nothing was found against it.') : question !== null ? `It asks: ${question} Put your answer into --say with your wish, then run it again.` : end === 'refused' ? 'Nothing was made.' : `In doubt. What was found against it:\n${doubts.map((one) => `- ${one}`).join('\n')}`);
    if (remarks.length && end !== 'refused') told.say(`Look at this yourself:\n${remarks.map((one) => `- ${one}`).join('\n')}`);
    if (isMade) { writeFileSync(join(folder, 'program.py'), programText(program)); told.say(`To go on by hand with its program: npm --silent run ask -- python --run ${typedAs(join(folder, 'program.py'))} --out ${typedAs(out)}`); }
    if (lies) told.say(saidUnchecked(out, lies, unchecked!));
    if (!isLaid && was.length) told.say(`What ${lies ? 'else ' : ''}lies in ${out} is of an earlier run.`);
    told.say(spent());
    told.row({ is: 'python', end, files: names, unseen, ...(lies ? { unchecked: lies.files.map((name) => join(lies.folder, name)) } : {}), note, question, doubts, remarks, stages: stages.length, redos: redos.length, answers: answers.length, cents: Math.round((asker.usd() + pictureState.spentUsd) * 10_000) / 100, seconds: Math.round((Date.now() - began) / 100) / 10, record: ran.folder, ...(two ? { twice: { moreSeconds: Math.round(two.ms.more / 100) / 10, other: beside } } : {}), ...(climb ? { ladder: join(folder, 'ladder.json') } : {}) });
    if (stop.aborted || ran.end.isCutOff) throw new Sentence(stop.aborted ? STOPPED : TOO_LONG);
    return { good: Number(end === 'done'), check: Number(end === 'in doubt'), left: Number(end === 'refused') + new Set([...read.files.flatMap(({ from: own, path }) => (path === null && given.names.includes(basename(own)) ? [basename(own)] : [])), ...unread]).size };
  } finally { ahead.abort(); rmSync(desk, { recursive: true, force: true }); await release(); }
}
