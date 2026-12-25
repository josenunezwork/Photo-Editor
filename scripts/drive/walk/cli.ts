// `npm run app:walk`: walks with one seed after another until its time is up, repeats and shortens what breaks, and
// keeps `state.json` and `report.md` current after every walk, so that a run that is killed leaves its findings.
import { appendFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { loadavg } from 'node:os';
import { join, relative } from 'node:path';

import { refuseHeldOutPath, refuseOutDir } from '../lib/guards';
import { startDevServer, type DevServer } from '../lib/server';
import { REPO_ROOT } from '../lib/session';
import { WALK_USAGE, parseWalkArgs, type WalkOptions } from './args';
import { signatureOf } from './faults';
import { emptyWalkState, reportText, settingWords, type FaultRecord, type WalkState } from './report';
import { shortenSteps } from './shorten';
import { Dice, sayStep, walkSteps, type WalkStep } from './steps';
import { Walker, type Broken, type WalkSetting } from './walker';

/** One walk ends after this many steps, so that no document grows without end. */
const STEPS_IN_A_WALK = 400;
const SHORTEN_MS = 5 * 60_000;
const REPLAY_SCHEMA = 'walk-steps-v1';

interface WalkFile {
  readonly schema: typeof REPLAY_SCHEMA;
  readonly signature: string;
  readonly setting: Omit<WalkSetting, 'url'>;
  readonly steps: readonly WalkStep[];
}

const log = (line: string): void => console.log(`${new Date().toTimeString().slice(0, 8)} ${line}`);
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const stamp = (): string => new Date().toISOString().slice(0, 19).replace(/[:T]/gu, '-');

/** Waits while the Mac is busy with other work; the time waited. */
async function waitForRoom(until: number, busyLoad: number): Promise<number> {
  const start = Date.now();
  let told = false;
  while (loadavg()[0]! > busyLoad && Date.now() < until) {
    if (!told) log(`waiting: the load is ${loadavg()[0]!.toFixed(0)}`);
    told = true;
    await sleep(5000);
  }
  return Date.now() - start;
}

function settingFor(options: WalkOptions, url: string, seed: number): WalkSetting {
  if (!options.vary) return { url, width: options.width, height: options.height, scheme: options.scheme, big: options.big };
  const dice = new Dice(seed ^ 0x5eed);
  const [width, height] = dice.of([[1440, 900], [1280, 720], [1920, 1080], [1024, 768]] as const);
  return { url, width, height, scheme: dice.chance(0.5) ? 'dark' : 'light', big: dice.chance(0.3) };
}

/** Most faults need the last few steps, and often some edit before them: the last tool taken and the last drag. */
function likelyStarts(walked: readonly WalkStep[]): (readonly WalkStep[])[] {
  const before = walked.slice(0, -4).reverse();
  const edit = [before.find((step) => step.do === 'tool'), before.find((step) => step.do === 'stroke')].filter((step) => step !== undefined);
  return [walked.slice(-4), [...edit, ...walked.slice(-4)], walked.slice(-12), walked.slice(-36)];
}

class WalkRun {
  private walker: Walker | null = null;

  constructor(private readonly options: WalkOptions, private readonly url: string, private readonly dir: string, readonly state: WalkState, private readonly until: number, private readonly serverPid: number | null) {}

  async close(): Promise<void> {
    await this.walker?.close();
    // The server is left to the caller, who stops it next.
    if (this.serverPid === null) await rm(join(this.dir, 'running'), { force: true });
  }

  private async walkerFor(setting: WalkSetting): Promise<Walker> {
    if (this.walker && settingWords(this.walker.setting) === settingWords(setting)) return this.walker;
    await this.walker?.close();
    this.walker = new Walker(setting, log);
    return this.walker;
  }

  /** night.sh ends what is named here when the walk itself dies. */
  private async noteRunning(): Promise<void> {
    await writeFile(join(this.dir, 'running'), `${this.serverPid?.toString() ?? ''}\n${this.walker?.profileDir ?? ''}\n`);
  }

  /** Walks until the time is up. A walk that cannot start is told and tried again with the next seed. */
  async go(): Promise<void> {
    let failedStarts = 0;
    await this.noteRunning();
    while (Date.now() < this.until) {
      this.state.waitedMs += await waitForRoom(this.until, this.options.load);
      if (Date.now() >= this.until) break;
      const seed = this.state.nextSeed;
      this.state.nextSeed += 1;
      // Kept before it walks: a seed that takes the whole run down is not walked again by the next start.
      await this.write();
      try {
        await this.oneWalk(seed);
        failedStarts = 0;
      } catch (error) {
        log(`the walk with seed ${seed.toString()} ended early: ${error instanceof Error ? error.message.split('\n')[0]! : String(error)}`);
        this.state.notes['A walk ended early and the next one took over (see the log)'] = (this.state.notes['A walk ended early and the next one took over (see the log)'] ?? 0) + 1;
        await this.walker?.close();
        this.walker = null;
        failedStarts += 1;
        if (failedStarts >= 5) throw error;
        await sleep(failedStarts * 3000);
      }
      await this.write();
    }
  }

  private async oneWalk(seed: number): Promise<void> {
    const { state } = this;
    const walker = await this.walkerFor(settingFor(this.options, this.url, seed));
    await walker.start();
    await this.noteRunning();
    walker.notes.length = 0;
    log(`seed ${seed.toString()}, ${settingWords(walker.setting)}`);
    state.walks += 1;
    const steps = walkSteps(seed);
    let step = steps.next().value as WalkStep;
    let met: { broken: Broken; walked: readonly WalkStep[]; pictures: readonly { after: number; jpeg: Buffer }[]; console: readonly string[] } | null = null;
    for (let count = 0; count < STEPS_IN_A_WALK && met === null && !walker.isOver && Date.now() < this.until; count += 1) {
      if (count % 20 === 19) state.waitedMs += await waitForRoom(this.until, this.options.load);
      const next = steps.next().value as WalkStep;
      const start = Date.now();
      const broken = await walker.play(step, next);
      state.walkedMs += Date.now() - start;
      this.count(walker);
      for (const one of broken) {
        const known = state.faults.find((fault) => fault.signature === signatureOf(one.fault));
        if (known) {
          known.times += 1;
          if (one.fault.kind === 'stopped') known.kind = 'stopped';
          const where = settingWords(walker.setting);
          if (!known.seenIn.includes(where)) known.seenIn.push(where);
        } else if (met === null) met = { broken: one, walked: walker.played.map((entry) => entry.step), pictures: [...walker.pictures], console: [...walker.events.consoleErrors] };
      }
      step = next;
    }
    for (const note of walker.notes) state.notes[note] = (state.notes[note] ?? 0) + 1;
    if (met) await this.keepFault(walker, seed, met);
  }

  private count(walker: Walker): void {
    const { state } = this;
    const last = walker.played.at(-1)!;
    state.steps += 1;
    state.kinds[last.step.do] = (state.kinds[last.step.do] ?? 0) + 1;
    if (last.skipped !== null) {
      state.skipped += 1;
      const why = `${last.step.do}: ${last.skipped}`;
      state.skips[why] = (state.skips[why] ?? 0) + 1;
    }
    if (last.step.do === 'checkUndo') state.checks.undo += 1;
    else if (last.step.do === 'checkSaved') state.checks.saved += 1;
    else if (last.stoodStillMs > 300) {
      state.slowest.push({ ms: last.stoodStillMs, words: sayStep(last.step), setting: settingWords(walker.setting) });
      state.slowest.sort((a, b) => b.ms - a.ms);
      state.slowest.length = Math.min(state.slowest.length, 8);
    }
  }

  private async keepFault(walker: Walker, seed: number, met: { broken: Broken; walked: readonly WalkStep[]; pictures: readonly { after: number; jpeg: Buffer }[]; console: readonly string[] }): Promise<void> {
    const { url: _url, ...setting } = walker.setting;
    const signature = signatureOf(met.broken.fault);
    const record: FaultRecord = { ...met.broken.fault, number: this.state.faults.length + 1, signature, times: 1, firstMinute: this.state.walkedMs / 60_000, seed, setting, walked: met.walked.length,
      steps: met.walked, repeats: false, broke: 0, playedAgain: 0, seenIn: [settingWords(setting)] };
    this.state.faults.push(record);
    log(`BROKE after ${met.walked.length.toString()} steps: ${signature}`);
    const folder = join(this.dir, 'faults', record.number.toString());
    await mkdir(folder, { recursive: true });
    const file = (steps: readonly WalkStep[]): string => `${JSON.stringify({ schema: REPLAY_SCHEMA, signature, setting, steps } satisfies WalkFile, null, 1)}\n`;
    await writeFile(join(folder, 'whole-walk.json'), file(met.walked));
    await writeFile(join(folder, 'steps.json'), file(met.walked));
    await writeFile(join(folder, 'console.txt'), `${met.console.join('\n')}\n`);
    for (const picture of met.pictures) await writeFile(join(folder, `after-step-${picture.after.toString()}.jpg`), picture.jpeg);
    const last = met.pictures.at(-1);
    if (last) record.picture = `after-step-${last.after.toString()}.jpg`;
    await this.write();

    const start = Date.now();
    // Waiting for the Mac does not count, and a fault met in the last minute still gets two.
    let until = Math.min(Math.max(this.until, start + 120_000), start + SHORTEN_MS);
    let waited = 0;
    const breaks = async (steps: readonly WalkStep[]): Promise<boolean> => {
      // Never past the end of the run: a Mac that stays busy would hold it for hours.
      const wait = await waitForRoom(Math.min(Date.now() + SHORTEN_MS, this.until), this.options.load);
      waited += wait;
      until = Math.min(until + wait, Math.max(this.until, start + 120_000));
      return walker.breaks(steps, signature).catch((error: unknown) => {
        log(`a try ended early: ${error instanceof Error ? error.message.split('\n')[0]! : String(error)}`);
        return false;
      });
    };
    const short = await shortenSteps(met.walked, likelyStarts(met.walked), breaks, () => Date.now() < until - 5000);
    record.tried = true;
    record.repeats = short.repeats;
    if (short.repeats) {
      record.steps = short.steps;
      await writeFile(join(folder, 'steps.json'), file(short.steps));
      for (; record.playedAgain < 3; record.playedAgain += 1) if (await breaks(short.steps)) record.broke += 1;
    }
    this.state.waitedMs += waited;
    this.state.shortenedMs += Date.now() - start - waited;
    log(short.repeats ? `shortest: ${short.steps.length.toString()} step(s), broke ${record.broke.toString()} of ${record.playedAgain.toString()} again (${short.tries.toString()} tries)` : `did not come back in ${short.tries.toString()} tries`);
    for (const step of short.repeats && short.steps.length <= 15 ? short.steps : []) log(`  ${sayStep(step)}`);
    await appendFile(join(this.dir, 'walks.log'), `${new Date().toISOString()} seed ${seed.toString()} ${signature}\n`);
  }

  async write(): Promise<void> {
    await writeFile(join(this.dir, 'state.json'), `${JSON.stringify(this.state, null, 1)}\n`);
    await writeFile(join(this.dir, 'report.md'), reportText(this.state, relative(REPO_ROOT, this.dir).startsWith('..') ? this.dir : relative(REPO_ROOT, this.dir)));
  }
}

async function readState(dir: string, seed: number): Promise<WalkState> {
  try {
    return JSON.parse(await readFile(join(dir, 'state.json'), 'utf8')) as WalkState;
  } catch {
    return emptyWalkState(seed);
  }
}

async function replay(path: string, url: string): Promise<number> {
  const file = JSON.parse(await readFile(refuseHeldOutPath(path, '--replay'), 'utf8')) as WalkFile;
  if (file.schema !== REPLAY_SCHEMA) throw new Error(`${path} is not a walk's steps.json.`);
  const walker = new Walker({ ...file.setting, url }, log);
  log(`looking for: ${file.signature}`);
  try {
    await walker.start();
    for (const [index, step] of file.steps.entries()) {
      const broken = await walker.play(step, file.steps[index + 1] ?? null);
      const played = walker.played.at(-1)!;
      log(`${(index + 1).toString().padStart(3)}. ${sayStep(played.step)}${played.first ? ` (first ${played.first})` : ''}${played.skipped ? ` — nothing done: ${played.skipped}` : ''}`);
      for (const { fault } of broken) log(`     BROKE: ${fault.message}${fault.place ? ` at ${fault.place}` : ''}`);
      if (broken.some(({ fault }) => signatureOf(fault) === file.signature)) {
        log('It still breaks.');
        return 1;
      }
      if (walker.isOver) break;
    }
    log('It did not break this time.');
    return 0;
  } finally {
    await walker.close();
  }
}

async function main(): Promise<number> {
  let options: WalkOptions;
  try {
    options = parseWalkArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`${error instanceof Error ? error.message : String(error)}\n\n${WALK_USAGE}`);
    return 2;
  }
  if (options.help) {
    console.log(WALK_USAGE);
    return 0;
  }
  let server: DevServer | null = null;
  let run: WalkRun | null = null;
  const stop = async (): Promise<void> => {
    await run?.close().catch(() => undefined);
    await server?.stop().catch(() => undefined);
  };
  const onSignal = (): void => {
    log('stopping');
    void stop().finally(() => process.exit(130));
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);
  try {
    if (options.url === null) server = await startDevServer(REPO_ROOT, log, {}, options.port);
    const url = server?.url ?? options.url!;
    if (options.replay !== null) return await replay(options.replay, url);
    const dir = refuseOutDir(options.out ?? join('.tmp/walk', stamp()), REPO_ROOT);
    await mkdir(dir, { recursive: true });
    const state = await readState(dir, options.seed);
    // night.sh counts these, because a walk that fell over cannot say so itself.
    if (Number(process.env.WALK_FELL_OVER) > 0) state.notes['The whole run fell over and was started again'] = Number(process.env.WALK_FELL_OVER);
    run = new WalkRun(options, url, dir, state, Date.now() + options.minutes * 60_000, server?.pid ?? null);
    await run.go();
    await run.write();
    log(`${state.faults.length.toString()} kind(s) of fault in ${state.steps.toString()} steps`);
    console.log(`report: ${join(dir, 'report.md')}`);
    return state.faults.length > 0 ? 1 : 0;
  } finally {
    await stop();
  }
}

main().then((code) => process.exit(code), (error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(2);
});
