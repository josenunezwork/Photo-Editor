import { countNoun } from '@/lib/shell/copyFormat';
import type { ProgramBoxError } from '@/lib/automation/programBox/programBox';
import { isList, isPicture, MOST_SEEN, namesOf, photoAlone } from '@/lib/automation/programBox/manyNames';
import { turnsFor } from '@/lib/automation/program/programTask';
import { isByKey } from '@/lib/automation/askWay/askByKey';
import { KEY_GOES_ON, usedUpWords } from '@/lib/automation/askWay/usedUp';
import { nextOf, type ProgramWriter, type WriterTrouble } from '@/lib/automation/program/writeProgram';
import { SIGN_IN_COPY, unlessPlan } from '@/lib/automation/askWay/signIn';
import { gearOf } from '@/lib/automation/program/writerGears';

/** “a, b and c”; of many the first five. */
function listed(all: readonly string[]): string {
  const some = all.length > 6 ? [...all.slice(0, 5), `${String(all.length - 5)} more`] : all;
  return some.length > 1 ? `${some.slice(0, -1).join(', ')} and ${some.at(-1)!}` : some[0] ?? '';
}

export const PROGRAM_BOX_COPY = {
  marked: 'You marked a part of the photo. The writer is told where it is, and only that part can change.', onlyMarked: 'Outside the part you marked nothing has changed.',
  title: 'Ask', cancel: 'Cancel', keep: 'Keep', run: 'Run', stop: 'Stop', save: 'Save', saveAll: 'Save All',
  about: 'Ask works in a closed box on this Mac. It sees only what you hand it, and nothing changes until you keep it.',
  program: 'Program', photo: 'This Photo', running: 'Working', files: 'Files…', results: 'Results', shown: 'New layers shown',
  wish: 'What should happen?', on: 'Use on', someFiles: (count: number) => (count === 1 ? '1 File' : `${String(count)} Files`), writer: 'Written by', write: 'Send and Try', picture: (count: number) => (count === 1 ? 'Send this small picture, too' : 'Send these small pictures, too'), showSent: 'Show All That Is Sent',
  looking: 'Looking at the result', writing: 'Writing the program', mending: 'Mending the program', showProgram: 'Show the Program', ownProgram: 'Write a Program Yourself',
  tooMany: (most: number) => `Ask takes ${countNoun(most, 'file')} at most. Choose fewer, then do the others after them.`,
  sameNames: (names: readonly string[]) => `Some of these files have the same name. Here ${names.length === 1 ? 'one of them is' : 'they are'} called ${listed(names.map(name => `“${name}”`))}.`,
  three: (all: number) => `These are the first three of ${String(all)}. Do they look right?`, doAll: (all: number) => `Do All ${String(all)}`,
  answer: 'Your answer', sendAnswer: 'Send Answer and Try', buttons: 'Your Buttons', keepButton: 'Save as a Button', buttonName: 'Name of the button', saveButton: 'Save', buttonKept: (name: string) => `“${name}” is one of your buttons now. It runs without asking a model.`,
  buttonFull: 'There is no room for one more button. Remove one first.', removeButton: (name: string) => `Remove “${name}”`, buttonGone: (name: string) => `“${name}” is removed.`, undo: 'Undo', before: 'Before', after: 'After',
  notYet: 'Not saved yet.', notSavedYet: (count: number) => `${count === 1 ? 'One file is' : `${countNoun(count, 'file')} are`} not saved yet.`, saveAndClose: 'Save and Close', throwAway: 'Discard', goBack: 'Go Back', saveAgain: 'Save Again',
  earlier: (count: number) => `${count === 1 ? 'One file' : countNoun(count, 'file')} from before ${count === 1 ? 'is' : 'are'} not saved yet.`, saveThem: (count: number) => (count === 1 ? 'Save It' : 'Save Them'), savedSome: (done: number, of: number) => `${String(done)} of ${String(of)} are in Downloads.`,
  doOthers: (count: number) => (count === 1 ? 'Do the Other One' : `Do the Other ${String(count)}`),
  twoHalves: 'It was made in two goes, and the second began to count anew: where a name was taken, (2) stands behind it. A list or sheet may show only one of the two.',
  stoppedEarly: (count: number) => `It did not come to its end. ${count === 1 ? 'One file was finished and is here' : `${countNoun(count, 'file')} were finished and are here`}: look before you save.`, stopped: 'Stopped.', unsure: (names: readonly string[]) => `It had read ${names.length === 1 ? 'this one' : 'these'}, too, and may not have finished ${names.length === 1 ? 'it' : 'them'}: ${namesOf(names, 20)}.`, keptButFiles: (count: number) => `The new layers are on your photo. ${count === 1 ? 'One file is' : `${countNoun(count, 'file')} are`} not saved yet.`, saved: 'Saved in Downloads.', savedInFront: 'Saved in Downloads. The name of its folder stands at the front of each file name.', notSaved: 'This could not be saved. Try again.', saving: (at: number, of: number) => `Saving ${String(at + 1)} of ${String(of)}`,
  changed: 'The photo has changed. Run the program again.', runAgain: 'Run Again', failed: 'The new layers could not be shown. They may be too large.',
  occupied: 'Turn off Before/After to see the new layers.', nothing: 'The program finished and gave nothing back.', unreadable: (count: number) => (count === 1 ? 'This file cannot be read here. It may be damaged.' : 'None of these files can be read here. They may be damaged.'), notMended: 'It did not work, and mending it did not help. Nothing has changed. Say it in other words, then try again.',
} as const;

const SHORT_NAMES: Readonly<Record<string, string>> = { codex: 'Codex', agy: 'Antigravity' };
export const writerName = ({ id, label }: ProgramWriter): string => gearOf(id).name ?? SHORT_NAMES[id] ?? label;

/** For the one line over the button: what goes along besides the words, the lists and the pictures. */
export const namesSent = (files: readonly { readonly name: string }[] | null, hasAdded = false): readonly string[] => (files
  ? [...(files.some(({ name }) => /\.ps[db]$/iu.test(name)) ? ['the names and words of your layers'] : []), files.length === 1 ? 'the file’s name' : 'the files’ names']
  : [hasAdded ? 'the names of both images and of the layers' : 'the names of the photo and its layers']);

/** The sentence over the button that sends. `isWhole`: the photo, or one of them, is no larger than its small picture. `asksFirst`: more of it may leave, after a price. */
export function sentWords(writer: ProgramWriter, files: readonly { readonly name: string }[] | null, pictures: number, isWhole = false, look = gearOf(writer.id).look, asksFirst: boolean | 'agy' = false, /** An image lies beside the open photo. */ hasAdded = false): string {
  const names = files?.map(({ name }) => name) ?? [], seen = names.filter(isPicture).length, photoshop = names.filter(name => /\.ps[db]$/iu.test(name)).length;
  const parts = ['your words', files ? (files.length === 1 ? 'the name and size of the file' : 'the names and sizes of the files') : `the name and size of the photo, the names of its layers${hasAdded ? ', the name and size of the image you added' : ''}`, ...(photoAlone(names) ? ['the places and colors of the things on the photo'] : []), ...(photoshop > 0 ? [`the names, places, colors, effects and words of the layers in your Photoshop ${photoshop === 1 ? 'file' : 'files'}, hidden ones too`] : []), ...(names.some(isList) ? ['the first 60 lines of your lists', 'cells further down in them that are unlike the others'] : []), ...(pictures === 0 ? [] : [hasAdded ? 'the small pictures below' : seen === 0 || files?.length === 1 ? 'the small picture below' : seen > MOST_SEEN ? `the first ${String(MOST_SEEN)} of your ${countNoun(seen, 'photo')}, small, as below` : seen > 1 ? `all ${countNoun(seen, 'photo')}, small, as below` : 'the small picture below'])];
  const what = `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)!}`;
  if (writer.kind === 'local') return `${writerName(writer)} reads ${what}, here on this Mac, and sends none of it on.`;
  const name = writerName(writer), next = nextOf(writer), /** What it may cost, whoever pays. */ pays = writer.id === 'claude' ? `\n${writer.paidBy === 'plan' ? SIGN_IN_COPY.pastPlan : SIGN_IN_COPY.pays[unlessPlan(writer.paidBy)]}` : '', /** Only with the photo tools (askDesk/whoLeads.ts). */ leads = next && look === 'always' ? next.name : null;
  const why = look === 'never' ? 'If the program has to look closer, has a mistake, or its result looks wrong to the app' : `So that ${name} can check the result`;
  const back = ['what it printed (this can hold words and sizes from your files)', 'the layers and words of what it made', ...(pictures > 0 ? ['small pictures of it, with the changed part close up'] : [])];
  return `${name}${leads ? `, or ${leads} for what is hard,` : ''} gets ${what}, ${isByKey(writer) ? 'with your API key' : 'with your own sign-in'}. ${isWhole ? (files && files.length > 1 ? 'Some of these photos are so small that their pictures are the whole photos.' : hasAdded ? 'One of the two is so small that its picture is all of it.' : 'This photo is so small that the picture is the whole photo.') : `The ${files ? 'files themselves stay' : hasAdded ? 'photo and the image themselves stay' : 'photo itself stays'} on this Mac${asksFirst === 'agy' ? ', unless you say yes to a picture' : asksFirst ? ', unless you say yes to a price' : ''}.`}\n${why}, this goes back, too, at most ${String(turnsFor(look) - 1)} times: ${back.slice(0, -1).join(', ')} and ${back.at(-1)!}.${leads ? ` What is hard or unclear by your words, such as a new color for one part, something taken away, a repair or a poster, ${leads} writes from the start, and of all else the last program, when two did not get there. That uses more of your plan.` : next ? ` When two programs did not get there, ${next.name} writes the last one. That uses more of your plan.` : ''}${pays}`;
}

/** What a program says at its end, without a “done” in front: the window says that itself. */
export function plainSay(say: string): string {
  const words = say.replace(/^\s*done\s*(?:[.!:,;–—]+\s*|$)/iu, '').trim();
  // A name of a file keeps its small letter.
  return /^\p{Ll}+(?:[\s,:]|$)/u.test(words) ? `${words.charAt(0).toUpperCase()}${words.slice(1)}` : words;
}

const WRITER_TROUBLES: Readonly<Record<WriterTrouble, string>> = {
  'plan-used-up': `${usedUpWords(null)} ${KEY_GOES_ON}`,
  consent: 'Nothing was sent. Press the button again.', 'too-long': 'This is too much to send at once. Choose fewer files or use fewer words.',
  timeout: 'No answer came in two minutes. Nothing has changed.', offline: 'The AI could not be reached. This Mac seems to have no internet connection right now. Nothing has changed. Connect it, then try again.',
  cancelled: 'Stopped.', 'no-program': 'No program came back. Say it in other words, then try again.', 'not-kept': PROGRAM_BOX_COPY.notMended, changed: PROGRAM_BOX_COPY.changed,
  failed: 'There was no answer. You may be signed out, or your plan may have no room left right now. Look under Power in Preferences, then try again.',
};
export const writerTrouble = (code: WriterTrouble): string => WRITER_TROUBLES[code];

/** The sentence of a command stands alone; what JavaScript puts before it is no help. */
const plain = (detail: string): string => detail.replace(/^(?:Uncaught )?Error: /u, '');
const FAILURES: Readonly<Record<ProgramBoxError['code'], string>> = {
  program: 'The program has a mistake', time: 'The program took too long and was stopped.', memory: 'The program needed too much memory and was stopped.',
  crashed: 'The box closed unexpectedly. Nothing has changed.', reply: 'The box closed unexpectedly. Nothing has changed.',
  result: 'The program gave back something that does not fit, so it was not used', input: 'This is too much for the box, or cannot be read.',
  cancelled: 'Stopped.', busy: 'The box is still working.', unavailable: 'The box could not be opened: this Mac is too busy right now. Try again in a moment.',
};

export function failureWords({ code, detail, line }: ProgramBoxError): string {
  if (code !== 'program' && code !== 'result') return FAILURES[code];
  return `${FAILURES[code]}${line ? ` in line ${String(line)}` : ''}${detail ? `: ${plain(detail)}` : '.'}`;
}
