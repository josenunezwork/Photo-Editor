/**
 * Ask from the command line. The first word says what to do (docs/agents/ask-cli.md); a wish has none:
 *
 *   npm run ask -- --in <photo or folder> --out <new folder> --say "make the background white" [--with plan|key] [--most DOLLARS] [--yes]
 *   npm run ask -- look | line | guide | recipes | show | run | review | cards | failed | mend | keep …
 *   npm run ask -- python --in <photo or folder> --out <new folder> --say "…"
 *   npm run ask -- python --guide | --run <program.py> --in … --out … | --show <name> --out …
 *   npm run ask:way [-- plan|key]
 *
 * It ends with 0 when all is good, with 2 when some photos are to look at or were left, with 1 when it could not run. The way to Claude is the one
 * the app has saved; `--with` counts for one run. Keys come from ANTHROPIC_API_KEY (and GEMINI_API_KEY or GOOGLE_API_KEY on `--ladder`), never from the command.
 */
import { rmSync } from 'node:fs';

import { deskToolsName } from '../askHarness/pyDeskToolsName';
import { lateTools } from '../pydesk/deskToolsPort';
import { oncePressed, pressHeard } from './askHands';
import { takeKeys } from './askKey';
import { forTerminal, rowText } from './askPlain';
import { askedIn, helpText, Sentence } from './askWords';

const keys = takeKeys(), typed = process.argv.slice(2), isJson = typed.includes('--json');
/** With `--json` the rows go out alone, and what a person reads goes beside them. */
const say = (line: string): void => { (isJson ? console.error : console.log)(forTerminal(line)); };
const halt = new AbortController(), TWIN_MS = 250;
// A terminal that was closed takes no more words, and what is made is handed over all the same.
for (const one of [process.stdout, process.stderr]) one.on('error', () => undefined);
/** The last word of a run that did not come to its end. */
const lastWord = (said: string): void => { console.error(said); if (isJson) console.log(rowText({ is: 'sum', failed: said })); };
let stopped = 'Stopped.';
// npm starts this in the folder of the project; the person meant the one they are in.
const hands = { here: process.env.INIT_CWD ?? process.cwd(), signal: halt.signal, told: { say, row: (row: object): void => { if (isJson) console.log(rowText(row)); } } };

try {
  const asked = askedIn(typed);
  if (asked.is === 'help') console.log(helpText());
  else if (asked.is === 'way') (await import('./askHere')).tellWay(asked.save, keys.claude, say);
  else {
    const stop = (): void => { halt.abort(new Error('Stopped.')); }, pressed = oncePressed(stop, () => { lastWord('Ended at once. What was saved before stays.'); process.exit(130); });
    // A terminal that is closed says so more than once by itself: that is nobody's second press.
    for (const [how, hear] of [['SIGINT', pressed], ['SIGTERM', pressed], ['SIGHUP', stop]] as const) {
      const early = process.listeners(how);
      process.on(how, hear);
      // The one of start.mjs goes only now, so that there is no moment in which nobody hears. The one of vite would end all at once, also at the end of the input.
      for (const one of early) { process.off(how, one); process.stdin.off('end', one); }
    }
    // The Python words clear up after themselves, and begin anew. What another one lays aside lies in one folder, which goes with the command, however that ends.
    if (asked.is !== 'python' && asked.is !== 'program') {
      stopped = 'Stopped. What was made so far is kept: the same command goes on, and nothing is made twice.';
      const desk = await (await import('./askHandOver')).openDesk();
      process.env.TMPDIR = desk;
      process.on('exit', () => { rmSync(desk, { recursive: true, force: true }); });
    }
    // Whoever writes a program runs this many times, so it loads only what that needs, and the app's tools at the first call that nothing kept answers.
    const { check, left } = asked.is === 'program'
      ? await (await import('./askProgram')).askProgram(asked, { ...hands, deskTools: (masks) => lateTools(deskToolsName(), async () => (await import('../askHarness/pyDeskTools')).deskTools(masks, await (await import('../askHarness/shellModels')).finderByWordsHere())) })
      : await (await import('./askHere')).carryOutHere(asked, keys, hands);
    if (check + left > 0) process.exitCode = 2;
  }
} catch (error) {
  await pressHeard();
  lastWord(forTerminal(error instanceof Sentence ? error.message : halt.signal.aborted ? stopped : 'Something went wrong that this command did not expect. Run it again.'));
  process.exitCode = 1;
}
// While node closes it hears nothing, and the twin of this Stop would end it as if nothing had been told.
if (halt.signal.aborted) await new Promise((done) => { setTimeout(done, TWIN_MS); });
