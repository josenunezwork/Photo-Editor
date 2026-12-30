/**
 * One sentence for a whole set. The device looks at every photo, one question sorts them by sheets, the program is written once
 * from the three that differ most and runs on each photo by itself. Code measures the set, eyes look at every result once.
 * What falls out gets one more try with a small change of its own; what is still wrong is left alone and named.
 */
import { printOf } from '@/lib/automation/askChain/picture';
import { programIn } from '@/lib/automation/program/programTask';
import { countNoun } from '@/lib/shell/copyFormat';

import { wrapped } from './kit';
import { howEven, standsOut, usualOf, type Evenness, type Trait } from './measure';
import { looksSheet, onStrong, photosSheet } from './sheets';
import { threeThatDiffer } from './three';
import type { Box, Own, PhotoFacts, Pixels, RunOne, SetAsk, SetEvent, SetFacts, SetJob, SetPorts, SetRow, Sorted } from './types';
import { BY_GROUND, BY_GROUND_WORDS, LOOK_PAGE, NOT_A_PRODUCT, OWN_PAGE, ownIn, seenIn, SET_PAGE, setAbout, SORT_PAGE, sortedIn, whyNot, type Seen } from './words';

/** Raised when the cut, the light or the helpers give another picture than before, so that no result of an older app is taken for one of this. */
const MADE_BY = 5;
/** Programs a set may cost before one runs on the three. */
const PROGRAMS = 3;
const ON_SORT = 12, ON_LOOK = 3, OWN_EDGE = 640;
/** Photos cut out side by side: each takes a few hundred megabytes. */
const CUTS_AT_ONCE = 2;
/** Questions side by side. */
const AT_ONCE = 4;
/** Traits that follow from the shape of a product and are no mistake: a pen is never as large as a jug. */
const BY_SHAPE: ReadonlySet<Trait> = new Set(['size', 'foot', 'shadow', 'side', 'tint']);

export class SetError extends Error { constructor(readonly code: 'cancelled' | 'none-fit' | 'no-program' | 'too-busy', message: string, options?: ErrorOptions) { super(message, options); this.name = 'SetError'; } }
export interface SetEnd { readonly program: string; readonly three: readonly string[]; readonly rows: readonly SetRow[]; readonly before: Evenness; readonly after: Evenness; /** One sentence for the person. */ readonly say: string }

async function each<T, R>(all: readonly T[], most: number, work: (one: T, at: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(all.length);
  let next = 0;
  // One that fails ends them all: nobody hears of what the others would still ask and pay.
  await Promise.all(Array.from({ length: Math.min(most, all.length) }, async () => { for (;;) { const at = next; next += 1; if (at >= all.length) return; try { out[at] = await work(all[at]!, at); } catch (error) { next = all.length; throw error; } } }));
  return out;
}
/** At most so many at once, in the order in which they come. */
function turns(most: number): <T>(work: () => Promise<T>) => Promise<T> {
  const free: (() => void)[] = [];
  let going = 0;
  return async (work) => { if (going >= most) await new Promise<void>((next) => { free.push(next); }); else going += 1; try { return await work(); } finally { const next = free.shift(); if (next) next(); else going -= 1; } };
}
const inParts = <T>(all: readonly T[], most: number): T[][] => Array.from({ length: Math.ceil(all.length / most) }, (_, n) => all.slice(n * most, (n + 1) * most));
const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text);

/** The device's own cut is whole and lies where the box is. */
function isFoundAt({ facts, height, not, width }: PhotoFacts, box: Box): boolean {
  if (!facts || (not !== null && not !== 'text')) return false;
  const one = { left: facts.box.left * width, top: facts.box.top * height, right: facts.box.right * width, bottom: facts.box.bottom * height }, size = (b: Box): number => Math.max(0, b.right - b.left) * Math.max(0, b.bottom - b.top);
  const both = size({ left: Math.max(one.left, box.left), top: Math.max(one.top, box.top), right: Math.min(one.right, box.right), bottom: Math.min(one.bottom, box.bottom) });
  return both > (size(one) + size(box) - both) * 0.75;
}

export async function runSet(job: SetJob, page: string, ports: SetPorts, signal: AbortSignal, tell: (event: SetEvent) => void = () => undefined): Promise<SetEnd> {
  const over = new AbortController();
  // Whatever ends it, no look that still waits for its turn is asked and paid for.
  try { return await setOf(job, page, ports, signal, tell, over.signal); } finally { over.abort(); }
}
async function setOf({ files, lists, words }: SetJob, page: string, ports: SetPorts, signal: AbortSignal, tell: (event: SetEvent) => void, over: AbortSignal): Promise<SetEnd> {
  const goesOn = (): void => { if (signal.aborted) throw new SetError('cancelled', 'Stopped.'); };
  const known = new Map<string, PhotoFacts>(), sorted = new Map<string, Sorted>(), leave = new Map<string, string>(), owns = new Map<string, Own>();
  /** An answer that nobody can read is asked for once more; the words are kind and the form is not. */
  const asked = async <T>(ask: SetAsk, read: (text: string) => T, isNone: (said: T) => boolean): Promise<T> => {
    const said = read(await ports.ask(ask, signal));
    if (!isNone(said)) return said;
    goesOn();
    return read(await ports.ask({ ...ask, words: `${ask.words}\n\nAnswer with the JSON alone: no other word before or after it.` }, signal));
  };
  /** What a close look at each cut found plainly wrong with it, and when that look is over: what is made of a photo waits for it. */
  const flaws = new Map<string, string | null>(), inTurn = turns(AT_ONCE - 1), inCut = turns(CUTS_AT_ONCE), looks = new Map<string, Promise<void>>();
  const isStopped = (): void => { goesOn(); over.throwIfAborted(); }, lookAtCuts = (names: readonly string[]): Promise<unknown> => Promise.all(inParts(names, ON_LOOK).map((some) => { const look = inTurn(async () => {
    isStopped();
    const all = await ports.look(some.map((name) => ({ name, own: owns.get(name) ?? null, thing: sorted.get(name)!.what })), signal);
    for (const [n, name] of some.entries()) {
      const { isMended, wrong } = all[n]!;
      flaws.set(name, wrong);
      if (isMended) { const { doubt, ...rest } = known.get(name)!; known.set(name, { ...rest, ...(doubt === BY_GROUND ? { doubt } : {}), isMended }); }
    }
  }); look.catch(() => undefined); for (const name of some) looks.set(name, look); return look; }));
  const fits = (name: string): boolean => { const { not } = known.get(name)!; return not === null || not === 'text'; };
  const sort = async (names: readonly string[]): Promise<void> => {
    isStopped();
    if (!names.length) return;
    const sheet = photosSheet(await Promise.all(names.map((name) => ports.small({ name }, 250))));
    const said = await asked({ for: 'sort', page: SORT_PAGE, words: `The sheet shows ${countNoun(names.length, 'photo')}, numbered 1 to ${names.length.toString()}. What is each?`, pictures: [sheet] }, sortedIn, ({ size }) => size === 0);
    // One that got no answer is taken for what the device says it is.
    for (const [n, name] of names.entries()) sorted.set(name, said.get(n + 1) ?? { is: 'product', what: 'the product', lies: false, box: null });
  };
  const made = new Map<string, Extract<RunOne, { made: object }>>();
  /** What one photo needs for itself, said by somebody who sees it, and what came of it so far. */
  const askOwn = async (name: string, why: string): Promise<ReturnType<typeof ownIn>> => {
    const photo = known.get(name)!, was = made.get(name), small = await ports.small({ name }, OWN_EDGE);
    return asked({ for: 'own', page: OWN_PAGE, words: `The product: ${sorted.get(name)!.what}. The first picture is the photo, ${small.width.toString()} by ${small.height.toString()} pixels${was ? '; the second is what was cut out of it, on a strong color that shows its holes; the third is what came out' : ''}. What is wrong: ${why}.`, pictures: [small, ...(was ? [onStrong(await ports.small({ aloneIn: was.made.kept }, OWN_EDGE)), await ports.small({ kept: was.made.kept }, OWN_EDGE)] : [])] }, (text) => ownIn(text, photo, photo.width / small.width), (one) => one === null);
  };
  /** One thing among others gets its box before anything else: its size counts for the size of all. */
  const boxed = async (name: string): Promise<void> => {
    isStopped();
    const said = await askOwn(name, 'other things are around it');
    if (!said || !('own' in said) || !said.own.box) { leave.set(name, said && 'leave' in said ? said.leave : whyNot('look')); return; }
    // What the device found by itself is that very thing: then its cut is the better one, as it saw all around it.
    if (isFoundAt(known.get(name)!, said.own.box)) return;
    const own = { box: said.own.box, near: true as const }, now = await inCut(() => { isStopped(); return ports.know(name, own, signal); });
    if (now.not === null || now.not === 'text') { owns.set(name, own); known.set(name, now); } else leave.set(name, whyNot(now.not, now.sides));
  };
  // Cutting out keeps the Mac busy and asking does not: a sheet is sorted as soon as its photos are cut out, and its cuts are looked at while the next ones are made.
  let cuts = 0;
  const cutting = new Map<string, Promise<void>>(), isCut = new Map<string, () => void>();
  for (const name of files) cutting.set(name, new Promise((resolve) => { isCut.set(name, resolve); }));
  const sorting = inParts(files, ON_SORT).map(async (names) => {
    await Promise.all(names.map((name) => cutting.get(name)));
    const some = names.filter((name) => known.get(name)!.not !== 'unread');
    await sort(some);
    lookAtCuts(some.filter((name) => sorted.get(name)!.is === 'product' && fits(name))).catch(() => undefined);
    const amid = some.filter((name) => sorted.get(name)!.is === 'amid');
    await each(amid, AT_ONCE, boxed);
    lookAtCuts(amid.filter((name) => !leave.has(name))).catch(() => undefined);
  });
  const cutAll = each(files, CUTS_AT_ONCE, async (name) => { known.set(name, await inCut(() => { isStopped(); return ports.know(name, {}, signal); })); cuts += 1; tell({ kind: 'cut', done: cuts, of: files.length }); isCut.get(name)!(); });
  await Promise.all([cutAll, ...sorting]);
  const readable = files.filter((name) => known.get(name)!.not !== 'unread');
  for (const name of files) if (known.get(name)!.not === 'unread') leave.set(name, whyNot('unread'));
  goesOn();

  /** Seen as a product, though the device could not cut it out whole: a box may help. */
  const toMend = new Map<string, string>();
  for (const name of readable) {
    const { not, sides } = known.get(name)!, { is } = sorted.get(name)!;
    if (is !== 'product' && is !== 'amid') leave.set(name, NOT_A_PRODUCT[is]);
    else if (not === 'fills') leave.set(name, whyNot('fills'));
    else if (is === 'product' && not !== null && not !== 'text') toMend.set(name, whyNot(not, sides));
  }
  const ready = readable.filter((name) => !leave.has(name) && !toMend.has(name));
  tell({ kind: 'sorted', fit: ready.length + toMend.size, alone: leave.size });
  if (ready.length === 0) throw new SetError('none-fit', `None of ${countNoun(files.length, 'photo')} shows a product that can be cut out whole.`);

  const three = threeThatDiffer(ready.map((name) => ({ ...known.get(name)!, not: null }))), run = async (program: string, name: string): Promise<RunOne> => {
    goesOn();
    const own = owns.get(name) ?? null, lies = sorted.get(name)?.lies ?? false, key = printOf(bytesOf(JSON.stringify([MADE_BY, known.get(name)!.print, wrapped(program), own, lies, ...(known.get(name)!.isMended ? ['mended'] : [])]))), before = await ports.record.get(key);
    if (before) return before;
    const one = await ports.run(program, name, { own, lies }, signal);
    goesOn();
    // A fault of the program or of the Mac costs nothing to find again, and may be gone by then.
    if (one.made || !(one.isProgram || one.isMac)) await ports.record.put(key, one);
    return one;
  };

  const about = setAbout(words, files.map((name) => ({ ...known.get(name)!, not: ready.includes(name) ? null : 'look' as const })), ready.filter((name) => sorted.get(name)!.lies).length, three, lists);
  const pictures = await Promise.all(three.map((name) => ports.small({ name }, OWN_EDGE)));
  const written = async (): Promise<string> => {
    for (let left = PROGRAMS, wrong = 'You gave no whole ```js block.', earlier = ''; ; left -= 1) {
      if (left === 0) throw new SetError('no-program', 'It did not work, and mending it did not help. Nothing has changed. Say it in other words, then try again.', { cause: wrong });
      const program = programIn(await ports.ask({ for: 'program', page: `${page}\n\n${SET_PAGE}`, words: `# ${about}${earlier}`, pictures }, signal));
      goesOn();
      if (program) {
        const tried: RunOne[] = [];
        for (const name of three) { await looks.get(name); tried.push(await run(program, name)); }
        const faults = tried.flatMap((one) => (one.made === null ? [one] : [])), ofProgram = faults.find(({ isProgram }) => isProgram);
        // Another program would not run either, so none is asked for.
        if (faults.filter(({ isMac }) => isMac).length * 2 > three.length) throw new SetError('too-busy', 'This Mac is too busy right now. Start it again later: nothing is asked or made twice.');
        // One photo that is too small is the photo's fault; two of three are the size's.
        if (!ofProgram && faults.length * 2 <= three.length) return program;
        wrong = (ofProgram ?? faults[0]!).why;
      }
      earlier = `\n\n## The program you wrote before\n\`\`\`js\n${program}\n\`\`\`\nIt stopped: ${wrong}\nWrite the whole program anew.`;
    }
  };
  const program = await written();
  tell({ kind: 'wrote', three });

  /** What the cuts say against themselves goes to the eyes: they see whether it is so. */
  const unsure = (some: readonly string[]): string => { const all = some.flatMap((name, n) => { const { doubt } = known.get(name)!; return doubt ? [`${(n + 1).toString()}: ${doubt}`] : []; }); return all.length ? ` A program is not sure of these cuts, so look there closely: ${all.join('; ')}.` : ''; };
  /** One sheet of up to three results. */
  const sheet = async (some: readonly string[], out: Map<string, Seen>): Promise<void> => {
    const ask = async (few: readonly string[]): Promise<void> => {
      isStopped();
      const shown = await Promise.all(few.map(async (name): Promise<readonly [Pixels, Pixels, Pixels]> => { const { kept } = made.get(name)!.made; return [await ports.small({ name }, OWN_EDGE), await ports.small({ aloneIn: kept }, OWN_EDGE), await ports.small({ kept }, OWN_EDGE)]; }));
      const said = await asked({ for: 'look', page: LOOK_PAGE, words: `The sheet shows ${countNoun(few.length, 'row')}. The products: ${few.map((name, n) => `${(n + 1).toString()}: ${sorted.get(name)!.what}`).join('; ')}.${unsure(few)} Is each right one right?`, pictures: [looksSheet(shown)] }, seenIn, ({ size }) => size === 0);
      // Nobody has seen it, so nobody says that it is right.
      for (const [n, name] of few.entries()) out.set(name, said.get(n + 1) ?? { ok: false, see: 'nobody has looked at it', bad: 1 });
    };
    await ask(some);
    // The close look saw nothing where the sheet of three has a fault: it may be the one of the row beside it, so that one is shown alone.
    if (some.length > 1) await Promise.all(some.filter((name) => !out.get(name)!.ok && flaws.get(name) === null).map((name) => ask([name])));
    // What the close look at the cut has found stays, also where this one, three to a sheet, does not see it.
    for (const name of some) { const flaw = flaws.get(name); if (flaw && out.get(name)!.bad < 2) out.set(name, { ok: false, see: flaw, bad: 2 }); }
  };
  /** Makes one after the other, and shows each three as soon as they are made. `make` says whether something came out. */
  const makeAndShow = async (names: readonly string[], make: (name: string) => Promise<boolean>, then: (some: readonly string[], seen: ReadonlyMap<string, Seen>) => void = () => undefined): Promise<Map<string, Seen>> => {
    const out = new Map<string, Seen>(), sheets: Promise<void>[] = [], wait: string[] = [], inLook = turns(AT_ONCE);
    let failed: { readonly error: unknown } | null = null;
    const show = (): void => { const some = wait.splice(0), one = inLook(() => sheet(some, out)).then(() => { then(some, out); }); one.catch((error: unknown) => { failed ??= { error }; }); sheets.push(one); };
    for (const name of names) {
      // A look that failed ends the making too.
      if (failed) break;
      if (await make(name)) wait.push(name);
      if (wait.length === ON_LOOK) show();
    }
    if (wait.length && !failed) show();
    await Promise.all(sheets);
    return out;
  };
  const oddOnes = (): Map<string, string> => {
    const all = [...made].flatMap(([name, { made: { facts } }]) => (facts ? [[name, facts] as const] : [])), usual = all.length ? usualOf(all.map(([, facts]) => facts)) : null, out = new Map<string, string>();
    if (usual) for (const [name, facts] of all) { const odd = standsOut(facts, usual).filter(({ trait }) => !BY_SHAPE.has(trait)); if (odd.length) out.set(name, odd.map(({ words: one }) => one).join(', ')); }
    for (const [name, { made: { facts } }] of made) if (!facts) out.set(name, 'the product is not where it should be');
    return out;
  };

  // One more try, each with its own small change. The program and its numbers stay, so nothing that comes out right here is off from the set.
  // What is wrong is asked about as soon as it is known, while others are still made.
  const again: string[] = [], firstOwns = new Map(owns), back = (name: string): void => { const was = firstOwns.get(name); if (was) owns.set(name, was); else owns.delete(name); }, second = new Map<string, string>(), mends: Promise<void>[] = [], inMend = turns(AT_ONCE);
  const mend = (name: string, why: string): void => {
    toMend.set(name, why);
    const one = inMend(async () => {
      isStopped();
      const said = await askOwn(name, why);
      if (!said || !('own' in said)) { if (!made.has(name)) leave.set(name, said?.leave ?? why); return; }
      // A box for one thing among others stays until another one is given; that one gets room around it, or it would come to the same.
      const own = said.own.box ? said.own : { ...owns.get(name), ...said.own };
      owns.set(name, own); again.push(name);
      if (!own.box && !own.even && !own.solid) return;
      const now = await inCut(() => { isStopped(); return ports.know(name, own, signal); });
      if (now.not !== null && now.not !== 'text') { second.set(name, whyNot(now.not, now.sides)); back(name); return; }
      const { doubt: _before, isMended: _was, ...rest } = known.get(name)!;
      known.set(name, { ...rest, ...(now.doubt ? { doubt: now.doubt } : {}), ...(now.isMended ? { isMended: now.isMended } : {}) });
    });
    one.catch(() => undefined);
    mends.push(one);
  };
  for (const [name, why] of [...toMend]) mend(name, why);
  let done = 0;
  const seen = await makeAndShow(ready, async (name) => {
    await looks.get(name);
    const one = await run(program, name);
    done += 1;
    if (one.made) { made.set(name, one); tell({ kind: 'made', name, done, of: ready.length }); } else if (one.isProgram) mend(name, 'nothing came out'); else leave.set(name, one.why);
    return one.made !== null;
  }, (some, all) => { for (const name of some) { const { bad, ok, see } = all.get(name)!; if (!ok && bad >= 2) mend(name, see); } });
  const first = new Map(made);
  for (const [name, why] of oddOnes()) if (!toMend.has(name)) mend(name, why);
  await Promise.all(mends);
  goesOn();
  // In the order of the photos, whichever answer came first.
  again.sort((a, b) => files.indexOf(a) - files.indexOf(b));
  for (const name of again) tell({ kind: 'again', name, why: toMend.get(name)! });
  // Only another cut can be without the fault that was seen: the same one, asked about again, is right by luck alone. For the same reason a new one has to pass twice.
  const isNewCut = (name: string): boolean => { const { box, even, solid } = owns.get(name)!, was = firstOwns.get(name); return Boolean((box && box !== was?.box) || (even && !was?.even) || (solid && !was?.solid)); };
  // Where the look at the cut has named the fault and the cut stays, nothing that is made of it can come out better: it is neither made nor asked about again.
  const isInVain = (name: string): boolean => Boolean(flaws.get(name)) && !isNewCut(name) && first.has(name) && (seen.get(name)?.bad ?? 3) < 3;
  const recut = again.filter((name) => { if (second.has(name)) return false; if (!isInVain(name)) return true; back(name); return false; });
  await Promise.all(inParts(recut.filter(isNewCut), ON_LOOK).map(async (some) => { await lookAtCuts(some); await Promise.all(some.filter((name) => flaws.get(name) === null).map((name) => lookAtCuts([name]))); }));
  const seenAgain = await makeAndShow(recut, async (name) => {
    const one = await run(program, name);
    if (one.made) made.set(name, one); else { second.set(name, one.why); back(name); }
    return one.made !== null;
  }), oddNow = oddOnes(), redone = recut.filter((name) => !second.has(name));
  for (const name of redone) {
    const now = seenAgain.get(name)!, before = seen.get(name), was = first.get(name);
    // The one with less wrong counts, not the newer one.
    if (was && before && now.bad >= before.bad && !now.ok) { made.set(name, was); back(name); } else seen.set(name, now);
  }

  const rows = files.map((name): SetRow => {
    const run = made.get(name), one = run?.made ?? null, row = { name, before: known.get(name)!.facts, own: owns.get(name) ?? null }, view = seen.get(name);
    if (!one || leave.has(name)) return { ...row, own: null, state: 'alone', why: leave.get(name) ?? second.get(name) ?? toMend.get(name) ?? whyNot('look'), kept: null, after: null };
    if (view && !view.ok && view.bad >= 3) return { ...row, state: 'alone', why: view.see || whyNot('look'), kept: null, after: null };
    // Rests along such a cut are thin, and both looks have let them through.
    const why = view?.ok === false ? view.see : oddNow.get(name) ?? (run?.say || (known.get(name)!.doubt === BY_GROUND ? BY_GROUND_WORDS : ''));
    return { ...row, state: why ? 'check' : 'good', why, kept: one.kept, after: one.facts };
  });
  const inSet = rows.filter(({ state }) => state !== 'alone'), facts = (of: 'before' | 'after'): (SetFacts | null)[] => inSet.map((one) => one[of]);
  return { program, three, rows, before: howEven(facts('before')), after: howEven(facts('after')), say: sayFor(rows) };
}

function sayFor(rows: readonly SetRow[]): string {
  const count = (state: SetRow['state']): number => rows.filter((one) => one.state === state).length, good = count('good'), check = count('check'), alone = count('alone');
  return [`${good.toString()} of ${countNoun(rows.length, 'photo')} ${good === 1 ? 'is' : 'are'} in the set.`, check ? `Please look at ${countNoun(check, 'photo')}.` : '', alone ? `${countNoun(alone, 'photo')} ${alone === 1 ? 'was' : 'were'} left as ${alone === 1 ? 'it was' : 'they were'}.` : ''].filter(Boolean).join(' ');
}
