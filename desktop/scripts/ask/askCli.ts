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
 * the app has saved; `--with` counts for one run. A key comes from ANTHROPIC_API_KEY alone.
 */
import { deskToolsName } from '../askHarness/pyDeskToolsName';
import { lateTools } from '../pydesk/deskToolsPort';
import { oncePressed } from './askHands';
import { takeKey } from './askKey';
import { forTerminal, rowText } from './askPlain';
import { askedIn, helpText, Sentence } from './askWords';

const key = takeKey(), typed = process.argv.slice(2), isJson = typed.includes('--json');
/** With `--json` the rows go out alone, and what a person reads goes beside them. */
const say = (line: string): void => { (isJson ? console.error : console.log)(forTerminal(line)); };
const halt = new AbortController(), TWIN_MS = 250;
// npm starts this in the folder of the project; the person meant the one they are in.
const hands = { here: process.env.INIT_CWD ?? process.cwd(), signal: halt.signal, told: { say, row: (row: object): void => { if (isJson) console.log(rowText(row)); } } };

try {
  const asked = askedIn(typed);
  if (asked.is === 'help') console.log(helpText());
  else if (asked.is === 'way') (await import('./askHere')).tellWay(asked.save, key, say);
  else {
    const early = process.listeners('SIGINT');
    process.on('SIGINT', oncePressed(() => { halt.abort(new Error('Stopped.')); }, () => { console.error('Stopped.'); process.exit(130); }));
    // The one of start.mjs goes only now, so that there is no moment in which nobody hears.
    for (const one of early) process.off('SIGINT', one);
    // Whoever writes a program runs this many times, so it loads only what that needs, and the app's tools at the first call that nothing kept answers.
    const { check, left } = asked.is === 'program'
      ? await (await import('./askProgram')).askProgram(asked, { ...hands, deskTools: (masks) => lateTools(deskToolsName(), async () => (await import('../askHarness/pyDeskTools')).deskTools(masks, await (await import('../askHarness/shellModels')).finderByWordsHere())) })
      : await (await import('./askHere')).carryOutHere(asked, key, hands);
    if (check + left > 0) process.exitCode = 2;
  }
} catch (error) {
  const said = forTerminal(error instanceof Sentence ? error.message : halt.signal.aborted ? 'Stopped.' : 'Something went wrong that this command did not expect. Run it again.');
  console.error(said);
  if (isJson) console.log(rowText({ is: 'sum', failed: said }));
  process.exitCode = 1;
  // While node closes it hears nothing, and the twin of this Stop would end it as if nothing had been told.
  if (halt.signal.aborted) await new Promise((done) => { setTimeout(done, TWIN_MS); });
}
