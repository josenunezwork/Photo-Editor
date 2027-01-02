/**
 * `npm run ask -- python` with a program that somebody else wrote, such as the person's own coding agent: the guide for it, a look at a photo or at what
 * it left, and the run itself (pydesk/ownProgram.ts). No model is asked, nothing is sent and nothing is spent, so nobody has to say yes.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { countNoun } from '@/lib/shell/copyFormat';

import { deskGuide } from '../pydesk/deskGuide';
import { lacksDesk } from '../pydesk/lockedPython';
import { fileInRequest, lookAtOwn, runOwnProgram, type OwnEnd, type OwnFinding, type OwnLook, type OwnStage, type OwnTry, type OwnView } from '../pydesk/ownProgram';
import { saidChanged, saidStayed } from '../pydesk/forPerson';
import { MOST_PHOTOS, openOut, photosIn, tellPassed } from './askFiles';
import { bindFolder, boundIn, boundTo, clearUnchecked, layOut, layUnchecked, lockOut, recordIn, saidUnchecked, typedAs, type Laid } from './askHandOver';
import type { Counts, Hands, Told } from './askHands';
import { PROGRAM_HEAD } from './askProgramGuide';
import { DESK_TAKES, readableFiles } from './askReadable';
import { HIDDEN } from './askRecord';
import { Sentence, type OwnAsked } from './askWords';

const MOST_GIVEN = 300, none: Counts = { good: 0, check: 0, left: 0 };
const isPicture = (name: string): boolean => /\.(?:png|jpe?g|webp|tiff?|ps[db])$/iu.test(name);
const seconds = (ms: number): string => `${(ms / 1000).toFixed(ms < 995 ? 2 : 1)} s`;
const inWords = ({ at, path, scale }: OwnView): string => `${path}, the place (${at.join(', ')})${Math.abs(scale - 1) < 0.01 ? '' : ` at ${scale.toFixed(2)} times`}`;
const namesOf = (names: OwnStage['names']): string => names.map(([name, what]) => `${name}: ${what}`).join('; ');

function tellStage({ calls, left, ms, of, printed, stage, title, views }: OwnStage, { say }: Told): void {
  const tools = calls.map(({ isKept, ms: took, tool }) => `cg.${tool} ${isKept ? 'kept' : seconds(took)}`);
  say(`${of === 1 ? 'The program' : `Stage ${stage} of ${of}, ${title}`}: ${[seconds(ms), ...tools].join(', ')}`);
  if (printed.trim()) say(printed.trimEnd().split('\n').map((line) => `  | ${line}`).join('\n'));
  for (const view of views) say(`  View: ${inWords(view)}`);
  if (left) say(`  Left ${left.name}, a ${left.isMask ? 'mask' : 'picture'} ${left.width} wide and ${left.height} high. Small: ${left.path}`);
}

const found = (all: readonly OwnFinding[]): string => all.map(({ at, file, id, why }) => `- ${file}, ${id}: ${why}${at && !why.includes(at.join(', ')) ? ` It is at (${at.join(', ')}).` : ''}`).join('\n');
function tellMade(out: string, { beside, changed = [], check, files, folder, goals, note, stayed = [] }: OwnTry, laid: readonly Laid[], { say }: Told): Counts {
  for (const { name } of laid.slice(0, files.length)) say(`Saved: ${join(out, name)}`);
  for (const { name } of laid.slice(files.length)) say(`Saved with it, as the program left it: ${join(out, name)}`);
  if (changed.length) say(saidChanged(changed));
  if (stayed.length) say(saidStayed(stayed, join(dirname(dirname(folder)), 'work')));
  if (note) say(`Its note: ${note}`);
  if (check?.facts.length) say(`What code measured:\n${check.facts.map((one) => `- ${one}`).join('\n')}`);
  if (check?.views.length) say(`To look at, each with a ruler in the picture’s own pixels:\n${check.views.map(({ path, title }) => `- ${title}: ${path}`).join('\n')}`);
  if (check?.broken.length) say(`Checks that did not work: ${check.broken.join('; ')}`);
  const measured = [...(check?.checked.includes('ground') ? ['the ground'] : []), ...(check?.checked.includes('thing') ? ['whether the thing stayed as it was'] : [])].join(' and ');
  if (goals.length) say(`Your goals. Code could measure ${measured ? `only ${measured}` : 'none of them'}, so hold each against what you see:\n${goals.map((one) => `- ${one}`).join('\n')}`);
  if (check?.doubts.length) say(`Code is not sure of these, and they may be right. Look there:\n${found(check.doubts)}`);
  if (check?.findings.length) say(`Code found against it:\n${found(check.findings)}`);
  say(`${check?.findings.length ? '' : `Code found nothing ${check?.doubts.length ? 'else ' : ''}against it${check?.broken.length ? ', as far as its checks worked' : ''}${check?.checked.length ? `. It checked only ${check.checked.join(', ')}` : ''}. `}Nobody has looked: open the views before you call it right.${beside.length ? ` ${countNoun(beside.length, 'file')} saved with it ${beside.length === 1 ? 'was' : 'were'} not measured.` : ''} All that was handed over so far: ${dirname(folder)}`);
  // What nobody could measure is no good result yet.
  return check?.findings.length || check?.broken.length ? { ...none, check: 1 } : { ...none, good: 1 };
}

function tellEnd(end: OwnEnd, stages: readonly OwnStage[], older: string | null, unchecked: string | null, { say }: Told): Counts {
  const last = stages.at(-1), before = stages.at(-2)?.names ?? [], still = older ? ` What ${unchecked ? 'else ' : ''}lies in ${older} is of the last run that ended with cg.finish.` : '', isWhole = last?.of === 1, again = isWhole ? 'A program with lines “# stage: …” goes on from the first stage that changed; without them all of it runs again.' : 'Mend it there and run it again: only that stage and what comes after it runs.';
  if (end.end === 'stopped') {
    const more = last!.stopped === 'time' ? '\nDo less in one stage, or make two of it.' : last!.stopped === 'memory' ? '\nLet go of large pictures that are not needed any more: del name.' : '';
    say(`Stopped in ${last!.of === 1 ? 'the program' : `stage ${last!.stage} of ${last!.of}, ${last!.title}`}:\n${last!.trouble!}${more}${before.length ? `\nIn memory before it: ${namesOf(before)}` : ''}\n${unchecked ? `${unchecked}\n` : 'Nothing was handed over. '}${still ? `${still.trimStart()} ` : ''}${again}`);
    return { ...none, left: 1 };
  }
  if (end.end === 'asks') { say(`The program asks: ${end.question!}\nAsk the person yourself, write what they answer into the program and run it again. Nothing was handed over.${still}`); return { ...none, left: 1 }; }
  say(`${end.isAgain ? 'Nothing changed, so nothing ran.' : 'It ran to its end.'}${end.question ? ` It stops to see: ${end.question}` : ''} Nothing was handed over: cg.finish(result, note) is still to come.${still}${last?.names.length ? `\nIn memory: ${namesOf(last.names)}` : ''}`);
  return none;
}

export async function askProgram(asked: OwnAsked, { deskTools, here, signal, told }: Pick<Hands, 'deskTools' | 'here' | 'signal' | 'told'>): Promise<Counts> {
  const trouble = lacksDesk();
  if (trouble) throw new Sentence(trouble);
  if (asked.does === 'guide') { const text = `${PROGRAM_HEAD}\n\n${await deskGuide(undefined, 'own')}`; told.say(text); told.row({ is: 'guide', text }); return none; }

  const out = resolve(here, asked.out), folder = recordIn(out), before = boundIn(out);
  const from = asked.given === null ? before?.from : resolve(here, asked.given), file = asked.does === 'run' ? resolve(here, asked.file) : null;
  if (from === undefined) throw new Sentence(`This is the first time for ${out}: name a photo, or a folder of them, after --in.`);
  if (file !== null && !existsSync(file)) throw new Sentence(`There is no program at ${file}.`);
  const text = file === null ? '' : readFileSync(file, 'utf8');
  if (file !== null && !text.trim()) throw new Sentence(`There is nothing in ${file}.`);
  // A program that lies beside the photos is none of them: with each change of it everything would run anew.
  const photos = photosIn(from, MOST_GIVEN, undefined, DESK_TAKES), lying = [...photos.names, ...photos.left.filter((name) => !name.endsWith('.py'))].map((name) => join(photos.folder, name));
  openOut(out, photos);
  boundTo(out, from, { mine: file });
  const release = await lockOut(out), tools = await deskTools(join(out, HIDDEN, 'cuts'));
  try {
    // A run that has just ended may have laid something there.
    const was = boundTo(out, from, { mine: file });
    if (!was) bindFolder(out, from, []);
    const read = await readableFiles(lying, join(out, HIDDEN, 'readable'), signal), given = read.files.flatMap(({ path }) => path ?? []), names = photos.names.filter((name) => read.files.some(({ from: own, path }) => path !== null && own === join(photos.folder, name)));
    for (const one of read.said) told.say(one);
    tellPassed(photos, told);
    const shut = photos.names.filter((name) => !names.includes(name)), withShut = (counts: Counts, more: readonly string[] = []): Counts => ({ ...counts, left: counts.left + new Set([...shut, ...more]).size });
    if (!names.length) throw new Sentence(`None of the photos in ${photos.folder} can be read.`);
    if (asked.does === 'show') {
      const { at, beside, over, what, zoom } = asked, all = what === null ? names.slice(0, MOST_PHOTOS) : at.map(() => what);
      const looks = (all.length ? all : [what!]).map((name, n): OwnLook => ({ what: name, over, beside, at: at[n] ?? null, zoom }));
      let seen = 0;
      const unseen: string[] = [];
      const fileOf = async (name: string, home: string): Promise<string | null> => await fileInRequest(name, home) ?? [join(out, name), resolve(here, name)].find((one) => isPicture(one) && existsSync(one)) ?? null;
      await lookAtOwn({ folder, given, tools, signal }, looks, fileOf, ({ said, trouble: wrong, views }, n) => {
        // Of all the photos one that cannot be read is told, and the others are shown.
        if (wrong && (what !== null || n === looks.length - 1 && !seen)) throw new Sentence(wrong);
        if (wrong) { told.say(wrong); unseen.push(looks[n]!.what); return; }
        seen += 1;
        if (!views.length) told.say(`${looks[n]!.what}: ${said ?? 'nothing'}`);
        for (const view of views) told.say(`${looks[n]!.what}: ${inWords(view)}. Its ruler counts the picture’s own pixels.${said ? `\n  ${said}` : ''}`);
        told.row({ is: 'view', of: looks[n]!.what, views, ...(said ? { measured: said } : {}) });
      });
      if (what === null) {
        if (names.length > all.length) told.say(`The first ${all.length} of ${names.length} photos. See another with --show NAME.`);
        told.say(`Now write a program by the guide and run it: npm --silent run ask -- python --run program.py --out ${typedAs(asked.out)}`);
      }
      return what === null ? withShut(none, unseen) : none;
    }

    const stages: OwnStage[] = [], began = Date.now();
    let kept = 0;
    const end = await runOwnProgram({
      folder, given, tools, signal, program: text, name: asked.file.split('/').at(-1)!,
      onStage: (one) => {
        stages.splice(one.stage - 1); stages.push(one); told.row({ is: 'stage', ...one });
        if (one.isKept) { kept = one.stage; return; }
        if (kept && one.stage === kept + 1) told.say(`${kept === 1 ? 'Stage 1 is' : `Stages 1 to ${kept} are`} as before${one.backMs === null ? '' : ` and came back in ${seconds(one.backMs)}`}.`);
        kept = 0;
        if (one.trouble === null || one.printed.trim() || one.views.length) tellStage(one, told);
      },
    });
    const row = (more: object): void => { told.row({ is: 'program', end: end.end, isAgain: end.isAgain, ...more, seconds: Math.round((Date.now() - began) / 100) / 10, record: folder }); };
    if (!end.made) {
      const { unchecked } = end, lies = unchecked && layUnchecked(out, unchecked);
      row({ question: end.question, files: [], ...(unchecked && lies ? { unchecked: lies.files.map((name) => join(lies.folder, name)), note: unchecked.note } : {}) });
      const counts = tellEnd(end, stages, was?.laid.length ? out : null, unchecked && lies && saidUnchecked(out, lies, unchecked), told);
      signal.throwIfAborted();
      return withShut(counts);
    }
    if (end.isAgain) told.say('Nothing changed since the last run, so nothing ran.');
    const { beside, check, files, note } = end.made;
    clearUnchecked(out);
    const laid = layOut(out, [...files, ...beside].map((name) => ({ name, path: join(end.made!.folder, name) })), was?.laid ?? []);
    bindFolder(out, from, laid);
    row({ files: laid.map(({ name }) => name), unmeasured: laid.slice(files.length).map(({ name }) => name), note, check });
    return withShut(tellMade(out, end.made, laid, told), check?.unread);
  } catch (error) {
    // Whoever wrote the program can do something with the reason.
    throw signal.aborted || error instanceof Sentence ? error : new Sentence(`This could not be run. ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  } finally { await tools.close(); await release(); }
}
