import { heldWords } from '../heldWords';
import { confirmPerson } from '../reviewPack/command';
import { NOTICE } from '../reviewPack/trust';
import type { ShowGesture } from './session';

export const SHOW_USAGE = `Show the product of a photo that a finished run holds for its outline, as Show the Product does in the app:
  method show --out RUN                                        the photos that wait
  method show --out RUN --photo PATH --pictures DIR            writes numbered.jpg: the photo with numbered boxes
    … --number N | --box LEFT,TOP,RIGHT,BOTTOM (in percent)    outlines the product in it; writes the draft on white and on gray
    … --add A | X,Y   --remove A | X,Y                         adds or takes away a part: a letter of the draft, or a place in percent
    … --back                                                   forgets the last act
    … --finish                                                 makes the picture with the run's look and checks; writes finished.jpg
    … --keep --missing "nothing" --left-over "nothing" --reviewer NAME (--owner-said "WORDS" | --person)
  method show --out RUN --photo PATH --leave "WHY" --reviewer NAME [--person]   leaves the photo to a person, with one sentence why
  method show --out RUN --photo PATH --undo --reviewer NAME [--person]          takes the last kept picture back
Nothing is written into RUN before --keep or --leave. --missing and --left-over say what you see in finished.jpg: anything but
"nothing" leaves the photo to a person. A kept photo is never Ready. An agent's is suggested by its name until a person accepts it.`;

const ACTS = ['--number', '--box', '--add', '--remove', '--back', '--finish', '--keep', '--leave', '--undo'] as const;
const SWITCHES = ['--back', '--finish', '--keep', '--undo', '--person'], VALUES = ['--out', '--photo', '--pictures', '--number', '--box', '--add', '--remove', '--leave', '--missing', '--left-over', '--reviewer', '--owner-said'];

/** Numbers from 0 to 100, as shares of the photo. */
function shares(text: string, count: number, flag: string): number[] {
  const values = text.split(',').map(part => part.trim() === '' ? NaN : Number(part));
  if (values.length !== count || values.some(value => !(value >= 0 && value <= 100))) throw new Error(`${flag} takes ${count} numbers from 0 to 100, percent of the photo's width and height.`);
  // Programs also write shares of one. Nobody means a place within the first percent of both sides.
  return values.every(value => value <= 1) ? values : values.map(value => value / 100);
}
export function readGesture(flag: string, text: string): ShowGesture {
  if (flag === '--number') {
    if (!/^[1-9]$/u.test(text)) throw new Error('--number takes a number of numbered.jpg.');
    return { kind: 'number', number: Number(text) };
  }
  if (flag === '--box') {
    const [left, top, right, bottom] = shares(text, 4, flag) as [number, number, number, number];
    if (right - left < 0.01 || bottom - top < 0.01) throw new Error('--box takes LEFT,TOP,RIGHT,BOTTOM: the right side lies right of the left one, the bottom below the top.');
    return { kind: 'box', box: { left, top, right, bottom } };
  }
  const kind = flag === '--add' ? 'add' : 'remove';
  if (/^[a-z]$/iu.test(text)) return { kind, at: { name: text } };
  const [x, y] = shares(text, 2, flag) as [number, number];
  return { kind, at: { x, y } };
}
/** Only these answers say that nothing is wrong: a doubt, or an answer that is not understood, leaves the photo to a person. */
export const isNothing = (answer: string): boolean => /^(?:nothing|none|no)\.?$/iu.test(answer.trim());
export const doubtOf = (missing: string, leftOver: string): string | null =>
  !isNothing(missing) ? `Something of the product may be missing: ${missing.trim()}` : !isNothing(leftOver) ? `Something that is not the product may be left: ${leftOver.trim()}` : null;

export async function runShowCommand(args: readonly string[]): Promise<void> {
  const flags = new Map<string, string>();
  for (let i = 0; i < args.length; i += 1) {
    const key = args[i]!, isSwitch = SWITCHES.includes(key);
    if (!isSwitch && !VALUES.includes(key)) throw new Error(`Unknown option ${key}.\n${SHOW_USAGE}`);
    const value = isSwitch ? 'yes' : args[i += 1];
    if (flags.has(key) || !value?.trim() || value.startsWith('--')) throw new Error('Repeated or missing value: ' + key);
    flags.set(key, value.trim());
  }
  const need = (key: string) => { const value = flags.get(key); if (value === undefined) throw new Error(`Missing ${key}.\n${SHOW_USAGE}`); return value; };
  const say = (value: object) => console.log(JSON.stringify({ type: 'show', ...value }));
  const out = need('--out'), acts = ACTS.filter(act => flags.has(act)), act = acts[0];
  if (acts.length > 1) throw new Error(`One act at a time: ${acts.join(', ')}.`);
  if (flags.has('--person') && !['--keep', '--leave', '--undo'].includes(act ?? '')) throw new Error('--person goes with --keep, --leave or --undo.');
  if (act !== '--keep') for (const key of ['--missing', '--left-over', '--owner-said']) if (flags.has(key)) throw new Error(`${key} goes with --keep.`);
  const { leavePhoto, openShow, photosToShow, undoKept } = await import('./session');
  if (!flags.has('--photo')) {
    if (flags.size > 1) throw new Error(`Missing --photo.\n${SHOW_USAGE}`);
    const { photos, left } = await photosToShow(out);
    say({ waiting: photos.map(({ source, why, methodReasons }) => ({ photo: source, why: heldWords({ source, status: 'held', reasons: methodReasons ?? why }), ...(left[source]?.kept.length ? { kept: left[source]!.kept.at(-1)!.by } : {}), ...(left[source]?.left ? { leftToYou: left[source]!.left!.why } : {}) })) });
    return;
  }
  const photo = need('--photo');
  if (act === '--leave' || act === '--undo') {
    const reviewer = { name: need('--reviewer'), kind: flags.has('--person') ? 'person' as const : 'agent' as const };
    if (reviewer.kind === 'person') await confirmPerson(reviewer.name);
    if (act === '--leave') { await leavePhoto(out, photo, need('--leave'), reviewer); say({ photo, leftToPerson: need('--leave') }); } else say({ photo, ...await undoKept(out, photo, reviewer) });
    return;
  }
  if (act === '--keep') {
    const name = need('--reviewer'), person = flags.has('--person'), ownerSaid = flags.get('--owner-said');
    if (person === (ownerSaid !== undefined)) throw new Error('Say who keeps it: an agent passes --owner-said "WORDS", what the owner of the photos told it in this session; a person passes --person.');
    const why = doubtOf(need('--missing'), need('--left-over')), reviewer = { name, kind: person ? 'person' as const : 'agent' as const };
    if (why) { await leavePhoto(out, photo, why, reviewer); say({ photo, leftToPerson: why }); process.exitCode = 2; return; }
    if (person) await confirmPerson(name);
    const session = await openShow({ out, source: photo, pictures: need('--pictures') });
    try { const { effect, picture, text } = await session.keep(reviewer, ownerSaid); say({ photo, [effect === 'accepted' ? 'acceptedBy' : 'suggestedBy']: name, picture, counts: text }); } finally { await session.close(); }
    return;
  }
  console.error(NOTICE);
  const session = await openShow({ out, source: photo, pictures: need('--pictures') });
  try {
    if (act === undefined) {
      say({ photo, picture: session.numbered, boxes: session.boxes.map(({ left, top, right, bottom }, i) => ({ number: i + 1, percent: [left, top, right, bottom].map(v => Math.round(v * 100)) })),
        next: 'Name the number that frames the whole product with --number, or give a box of your own with --box.' });
    } else if (act === '--back') say({ photo, picture: await session.back() });
    else if (act === '--finish') {
      const { picture, held } = await session.finish();
      if (!picture) process.exitCode = 2;
      say(picture ? { photo, picture, next: 'Look at it afresh. Is anything of the product missing? Is anything left that is not the product? Answer both with --keep.' }
        : { photo, picture, held, why: heldWords({ source: photo, status: 'held', reasons: held }), next: 'Correct the outline, or leave the photo to a person with --leave.' });
    } else {
      const draft = await session.show(readGesture(act, need(act)));
      if (!draft) { process.exitCode = 2; say({ photo, picture: null, next: 'Nothing stands out there. Try another box or place.' }); return; }
      say({ photo, picture: draft.picture, places: draft.places.map(({ name, what }) => ({ letter: name, what: what === 'left-out' ? 'stands in the box and was left out' : 'the edge is not clear here' })),
        ...(draft.wouldHold ? { wouldHold: heldWords({ source: photo, status: 'held', reasons: [draft.wouldHold] }) } : {}), next: 'Correct it with --add or --remove, or go on with --finish.' });
    }
  } finally { await session.close(); }
}
