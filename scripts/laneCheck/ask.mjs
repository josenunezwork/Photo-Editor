// `node scripts/laneCheck/ask.mjs`: does this branch make Ask worse than main? See scripts/README.md, "Ask checker".
import { mkdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { headlessLaunchOptions } from '../headlessBrowser/launchOptions.mjs';
import { buildApp, refuseHeldOut, serve } from './app.mjs';
import { runSequence } from './askCheck.mjs';
import { AskPage } from './askPage.mjs';
import { KNOWN } from './askKnown.mjs';
import { apart, failsToo, formatSequence, parseSequence, randomSequence, shrink, signature, verdict } from './askSequence.ts';

const { values: options } = parseArgs({ options: {
  base: { type: 'string', default: 'main' }, head: { type: 'string' }, minutes: { type: 'string', default: '8' }, seed: { type: 'string', default: '1' },
  workers: { type: 'string', default: '4' }, replay: { type: 'string' }, known: { type: 'boolean', default: true }, random: { type: 'boolean', default: true },
  // Every sequence, known and random, on this one photo (a name from photos.mjs, such as `huge`).
  photo: { type: 'string' },
}, allowNegative: true });
const root = resolve(import.meta.dirname, '../..'), started = Date.now(), seed = Number(options.seed), workers = Number(options.workers);
for (const value of Object.values(options)) refuseHeldOut(value);
if (![seed, workers, Number(options.minutes)].every((value) => Number.isFinite(value) && value > 0)) throw new Error('--minutes, --seed and --workers take a number above 0.');
const clock = () => { const s = Math.round((Date.now() - started) / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const say = (line) => console.log(`[${clock()}] ${line}`);
const out = join(root, '.tmp/laneCheck', new Date(started).toISOString().replace(/[:.]/gu, '-'));
mkdirSync(out, { recursive: true });

const [headBuild, baseBuild] = await Promise.all([buildApp(root, options.head ?? null, say), buildApp(root, options.base, say)]);
const head = await serve(headBuild.dir), base = await serve(baseBuild.dir);
say(`branch ${headBuild.name}, base ${baseBuild.name}${headBuild.key === baseBuild.key ? ' (the same app)' : ''}`);
const replayLine = (sequence) => `node scripts/laneCheck/ask.mjs --base ${baseBuild.commit.slice(0, 10)}${options.head ? ` --head ${headBuild.commit.slice(0, 10)}` : ''} --replay "${formatSequence(sequence)}"`;

const deadline = started + Number(options.minutes) * 60_000;
/** The last part of the time is kept for explaining what was found. */
const lastStart = started + Number(options.minutes) * 60_000 * 0.75;
const count = { run: 0, known: 0, base: 0 }, findings = [];
/** Signatures already looked into: 2 is enough. A WORSE one counts as 2, an uncertain one may be tried again once. */
const settled = new Map(), unsure = new Set();
const knownLeft = options.known ? KNOWN.map(parseSequence) : [];
let nextRandom = 1, pictures = 0;

const runOn = async (browser, server, sequence, shot) => { if (server === base) count.base += 1; return (await runSequence(browser, server.url, sequence, { shot })).failures; };

/** A sequence failed on the branch: is it the branch's doing, and what is the shortest way to it? */
async function explain(browser, sequence, failures) {
  const onBase = await runOn(browser, base, sequence), explained = new Set();
  for (const failure of apart(failures)) {
    const wanted = signature(failure), cut = { ...sequence, steps: sequence.steps.slice(0, Math.max(1, failure.step)) };
    if (failsToo(onBase, failure, sequence)) { report({ kind: 'OLDER', failure, sequence: cut }); continue; }
    if (explained.has(wanted) || (settled.get(wanted) ?? 0) >= 2) continue;
    if (Date.now() > deadline) { report({ kind: 'UNSTEADY', failure, sequence: cut, times: 'seen once; no time was left to repeat it' }); continue; }
    settled.set(wanted, 2);
    say(`only the branch fails: ${failure.rule} (${failure.about}); shortening "${formatSequence(cut)}"`);
    const found = (list) => list.find((other) => signature(other) === wanted);
    const onBranch = async (candidate) => Date.now() < deadline && found(await runOn(browser, head, candidate)) !== undefined;
    const onlyBranch = async (candidate) => {
      const again = Date.now() < deadline ? found(await runOn(browser, head, candidate)) : undefined;
      return again !== undefined && !failsToo(await runOn(browser, base, candidate), again, candidate);
    };
    let short = await shrink(await onBranch(cut) ? cut : sequence, onBranch);
    // Shortening can slide from the branch's fault to an older one of the same name; then both builds are asked each time.
    if (short !== sequence && failsToo(await runOn(browser, base, short), found(await runOn(browser, head, short)) ?? failure, short)) short = await shrink(sequence, onlyBranch);
    const branch = [], older = [], shot = join(out, `${String(++pictures).padStart(2, '0')}-${failure.rule.replace(/\W+/gu, '-')}.png`);
    let baseSaid = [], also = [];
    for (let time = 0; time < 3; time++) {
      const again = await runOn(browser, head, short, shot), hit = found(again);
      also = again.filter((other) => signature(other) !== wanted);
      for (const other of also) explained.add(signature(other));
      branch.push(hit !== undefined);
      baseSaid = await runOn(browser, base, short);
      older.push(failsToo(baseSaid, hit ?? failure, short));
    }
    const kind = verdict(branch, older);
    if (kind !== 'WORSE') settled.set(wanted, unsure.has(wanted) ? 2 : 1);
    unsure.add(wanted);
    report({ kind, failure, sequence: short, shot, also: also.filter((other) => !failsToo(baseSaid, other, short)), times: `branch ${branch.filter(Boolean).length} of 3, base ${older.filter(Boolean).length} of 3`, baseSaid });
  }
}

function report(finding) {
  const text = formatSequence(finding.sequence);
  // An older fault is listed once, by its shortest sequence so far; each new one is listed for every shortest sequence.
  const twin = findings.find((other) => other.kind === finding.kind && (finding.kind === 'OLDER' ? signature(other.failure) === signature(finding.failure) : formatSequence(other.sequence) === text));
  if (twin) { if (finding.sequence.steps.length < twin.sequence.steps.length) twin.sequence = finding.sequence; return; }
  findings.push({ ...finding, at: clock() });
  if (finding.kind !== 'OLDER') say(`${finding.kind}: ${finding.failure.rule} (${finding.failure.about}) in "${text}"`);
}

async function worker() {
  let browser = await chromium.launch(headlessLaunchOptions());
  try {
    for (;;) {
      // A browser that ran out of memory (a 12 MP photo on many workers) is started again, not run against forever.
      if (!browser.isConnected()) browser = await chromium.launch(headlessLaunchOptions());
      const known = knownLeft.shift();
      if (!known && !(options.random && Date.now() < lastStart)) return;
      const picked = known ?? randomSequence(seed, nextRandom++);
      const sequence = options.photo ? { ...picked, photo: options.photo } : picked;
      const failures = await runOn(browser, head, sequence);
      count[known ? 'known' : 'run'] += 1;
      if (failures.length > 0) await explain(browser, sequence, failures);
    }
  } finally { await browser.close(); }
}

let worse = [];
try {
  if (options.replay) {
    const browser = await chromium.launch(headlessLaunchOptions()), sequence = parseSequence(options.replay), results = [];
    for (const [name, server] of [['branch', head], ['base', base]]) {
      say(`${name}: ${formatSequence(sequence)}`);
      results.push((await runSequence(browser, server.url, sequence, { shot: join(out, `${name}.png`), log: console.log })).failures);
    }
    await browser.close();
    worse = results[0].filter((failure) => !failsToo(results[1], failure, sequence));
    for (const failure of results[0]) console.log(`${worse.includes(failure) ? 'WORSE' : 'OLDER'}  ${failure.rule} (${failure.about}): ${failure.detail}`);
    console.log(`${results[0].length === 0 ? 'The branch did this without a fault.' : `Pictures: ${relative(root, out)}/`} Time ${clock()}.`);
  } else {
    // A build that cannot open a photo fails every sequence the same slow way, so it is asked once first.
    const browser = await chromium.launch(headlessLaunchOptions());
    for (const [name, server] of [['base', base], ['branch', head]]) {
      try { await (await AskPage.open(browser, server.url, { photoName: 'plain' })).close(); } catch (error) {
        console.log(`\n${name === 'branch' ? 'WORSE' : 'STOPPED'}  the ${name} ${(name === 'branch' ? headBuild : baseBuild).name} is broken: ${error.message}\nNothing else was checked. Time ${clock()}.`);
        await browser.close(); head.stop(); base.stop();
        process.exit(name === 'branch' ? 1 : 2);
      }
    }
    await browser.close();
    await Promise.all(Array.from({ length: workers }, worker));
    worse = findings.filter((finding) => finding.kind === 'WORSE');
    const older = findings.filter((finding) => finding.kind === 'OLDER');
    if (older.length > 0) console.log(`\nOLDER (the base does this too)\n${older.map(({ failure, sequence }) => `   ${failure.rule} (${failure.about}): "${formatSequence(sequence)}"`).join('\n')}`);
    for (const kind of ['UNSTEADY', 'WORSE']) for (const { failure, sequence, shot, times, also = [], baseSaid, at } of findings.filter((finding) => finding.kind === kind)) {
      console.log(`\n${kind}  ${failure.rule} (${failure.about}), found at ${at}\n   ${failure.detail}\n   ${replayLine(sequence)}`);
      console.log(`   ${times}${shot ? `; picture ${relative(root, shot)}` : ''}`);
      for (const other of also) console.log(`   Then also: ${other.rule} (${other.about}): ${other.detail}`);
      if (kind === 'WORSE' && baseSaid.length > 0) console.log(`   The base fails at another step: ${baseSaid[0].rule} (${baseSaid[0].about})`);
    }
    const tally = (kind) => findings.filter((finding) => finding.kind === kind).length;
    if (older.length > 0) console.log('\nTo watch one of these: --replay "<sequence>"');
    console.log(`\n${count.known} known and ${count.run} random sequences (seed ${seed}), ${count.base} runs on the base. WORSE ${tally('WORSE')}, OLDER ${tally('OLDER')}, UNSTEADY ${tally('UNSTEADY')}. Time ${clock()}.`);
  }
} finally {
  head.stop(); base.stop();
}
process.exit(worse.length > 0 ? 1 : 0);
