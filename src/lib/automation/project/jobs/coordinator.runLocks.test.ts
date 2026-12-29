import { describe, expect, it } from 'vitest';
import { AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE, AutomationExecutionGate, type AutomationLockManager } from '@/lib/automation/recipe/executionGate';
import { AutomationJobCoordinator, type AutomationJobCoordinatorOptions } from './coordinator';
import { AutomationJobsDatabase } from './database';
import { keepProjectMethodResults } from './projectMethodKeep';
import { methodJobTestSetup } from './projectMethodTestFixtures';

/** One origin's Web Locks: exclusive, first come first served. `close(tab)` is that tab dying: its locks go, its waits too. */
function originLocks() {
  type Entry = { tab: string; name: string; start: () => void; free: () => void };
  const held = new Map<string, Entry>();
  let waiting: Entry[] = [];
  const grant = () => {
    for (const entry of [...waiting]) {
      if (held.has(entry.name)) continue;
      waiting = waiting.filter(row => row !== entry);
      held.set(entry.name, entry);
      entry.start();
    }
  };
  return {
    holder: (name: string) => held.get(name)?.tab ?? null,
    waiters: (name: string) => waiting.filter(entry => entry.name === name).map(entry => entry.tab),
    close(tab: string) {
      waiting = waiting.filter(entry => entry.tab !== tab);
      for (const entry of [...held.values()]) if (entry.tab === tab) entry.free();
    },
    manager: (tab: string): AutomationLockManager => ({
      request: (name, _options, callback) => new Promise((resolve, reject) => {
        const entry: Entry = { tab, name,
          free: () => { if (held.get(name) === entry) { held.delete(name); grant(); } },
          start: () => { void Promise.resolve().then(callback).then(resolve, reject).finally(entry.free); } };
        waiting.push(entry);
        grant();
      }),
    }),
  };
}
const EDITOR = 'gimpshop-automation-execution';
const RUN_HOST = `${EDITOR}:run-host`;
const settle = () => new Promise(resolve => setTimeout(resolve, 0));
async function until(ready: () => boolean) {
  for (let turn = 0; turn < 20_000; turn++) { if (ready()) return; await settle(); }
  throw new Error('The awaited step never came: a deadlock.');
}

/** A three-photo Look run whose photos each wait for `release`, and tabs that pump it as the provider does. */
async function origin() {
  const clock = { now: 1_000 };
  const s = await methodJobTestSetup(() => clock.now);
  const locks = originLocks();
  const making: { tab: string; photo: string; release: () => void }[] = [];
  const tab = (name: string, more: Partial<AutomationJobCoordinatorOptions> = {}) => {
    const lockManager = locks.manager(name);
    const editor = new AutomationExecutionGate({ lockManager });
    const host = new AutomationExecutionGate({ lockManager, lock: 'run-host' });
    // A database of its own, as each tab has: they share only what is stored.
    const database = new AutomationJobsDatabase({ indexedDb: s.indexedDb, databaseName: s.databaseName, now: () => clock.now, readProject: async () => s.project });
    const coordinator = new AutomationJobCoordinator({
      database, ownerId: name, now: () => clock.now, getRuntime: () => null, getProject: async () => s.project, editorGate: editor,
      // No renewal: a tab whose timers are frozen, the case the run-host lock exists for.
      heartbeatTimer: { set: () => null, clear: () => undefined }, findAutoResumeBlocker: async () => null,
      projectMethod: { readSource: async (_project, id) => {
        await new Promise<void>(release => making.push({ tab: name, photo: id, release }));
        return s.sources.find(source => source.identity === id)!;
      } }, ...more,
    });
    return { editor, host, pump: () => host.runExclusive(() => coordinator.runNext(AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE)),
      /** How a build from before the run-host lock pumps: the editor lock alone, around everything. */
      oldPump: () => editor.runExclusive(() => coordinator.runNext(AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE)) };
  };
  const job = async () => (await s.database.load('method-job')).job!;
  const finish = async (run: Promise<unknown>) => {
    let done = false;
    void run.finally(() => { done = true; }).catch(() => undefined);
    let next = 0;
    await until(() => { for (; next < making.length; next++) making[next]!.release(); return done; });
    return run;
  };
  return { ...s, clock, locks, making, tab, job, finish };
}

// Each case builds and runs a real saved Look on three photos: slow on a loaded machine.
describe('a Look run and the two origin-wide locks', { timeout: 90_000 }, () => {
  it('lets a person open, place and Keep in any tab while the run works, and still finishes', async () => {
    const o = await origin();
    const a = o.tab('a'), b = o.tab('b');
    const run = a.pump();
    await until(() => o.making.length > 0);
    // The run holds its first photo open for as long as this takes: before the locks were split, neither call returned.
    const done: string[] = [];
    void a.editor.runExclusive(() => { done.push('same tab'); });
    void b.editor.runExclusive(() => { done.push('other tab'); });
    await until(() => done.length === 2);
    expect(o.locks.holder(RUN_HOST)).toBe('a');
    expect((await o.job()).status).toBe('running');
    await o.finish(run);
    expect((await o.job()).batchSummary).toMatchObject({ processed: 3, skipped: 0 });
  });

  it('never lets a second tab take a live run, even past its lease, and resumes it when that tab dies', async () => {
    const o = await origin();
    const a = o.tab('a'), b = o.tab('b');
    const dead = a.pump();
    void dead.catch(() => undefined);
    await until(() => o.making.length > 0);
    o.making[0]!.release();
    await until(() => o.making.length > 1);
    o.clock.now += 60_000;
    let taken = false;
    const second = b.pump().then(result => { taken = true; return result; });
    for (let turn = 0; turn < 50; turn++) await settle();
    expect(taken).toBe(false);
    expect(o.locks.waiters(RUN_HOST)).toEqual(['b']);
    expect(await o.job()).toMatchObject({ status: 'running', lease: { ownerId: 'a' } });

    o.locks.close('a');
    expect(await o.finish(second)).toMatchObject({ status: 'ran', jobId: 'method-job' });
    expect((await o.job()).batchSummary).toMatchObject({ processed: 3, skipped: 0 });
    // The first photo was stored before the crash; the next tab starts at the second.
    expect(o.making.filter(row => row.tab === 'b').map(row => row.photo)).toEqual(o.sources.slice(1).map(source => source.identity));
  });

  it('waits for a tab on an older build, which holds only the editor lock for its whole run', async () => {
    const o = await origin();
    const old = o.tab('old'), next = o.tab('next');
    let release!: () => void;
    const claim = await o.database.claim('method-job', 'old', 12_000);
    if (claim.status !== 'claimed') throw new Error('expected the older tab to hold the run');
    const oldRun = old.editor.runExclusive(() => new Promise<void>(resolve => { release = resolve; }));
    const pump = next.pump();
    for (let turn = 0; turn < 50; turn++) await settle();
    expect(await o.job()).toMatchObject({ status: 'running', lease: { ownerId: 'old' } });
    release();
    await oldRun;
    await o.finish(pump);
    expect((await o.job()).status).toBe('succeeded');
  });

  it('stores each photo once when a tab on an older build takes over a live run', async () => {
    const o = await origin();
    let reading = () => undefined as void;
    let read: Promise<void> | null = null, atRead = false;
    const next = o.tab('next', { getProject: async () => { if (read) { atRead = true; await read; } return o.project; } });
    const old = o.tab('old', { editorGate: undefined });
    const lost = next.pump();
    await until(() => o.making.length > 0);
    o.making[0]!.release();
    await until(() => o.making.length > 1);
    // Stop the second photo between its lease check and its write: there only the write's own fence can refuse it.
    read = new Promise(resolve => { reading = resolve; });
    o.making[1]!.release();
    await until(() => atRead);
    // The new tab holds only run-host while it works, so nothing stops the old tab from calling its run an orphan.
    const taken = old.oldPump();
    await until(() => o.making.some(row => row.tab === 'old'));
    reading();
    expect(await lost).toEqual({ status: 'lost-fence', jobId: 'method-job' });
    expect(await o.job()).toMatchObject({ status: 'running', lease: { ownerId: 'old' }, batchSummary: { processed: 1, skipped: 0 } });
    await o.finish(taken);
    expect(await o.job()).toMatchObject({ status: 'succeeded', batchSummary: { processed: 3, skipped: 0 } });
    expect(o.making.filter(row => row.tab === 'old').map(row => row.photo)).toEqual(o.sources.slice(1).map(source => source.identity));
  });

  it('never stores a result over a photo that was changed while the run was making it, and Keep refuses it', async () => {
    const o = await origin();
    const a = o.tab('a');
    const run = a.pump();
    await until(() => o.making.length > 0);
    await a.editor.runExclusive(() => {
      o.project.documents[0]!.source = { kind: 'snapshot', tileDocumentId: 'edited-by-hand', fidelity: 'editable' };
    });
    await o.finish(run);
    const { items } = await o.database.listItems('method-job');
    expect(items.map(item => item.status)).toEqual(['skipped', 'succeeded', 'succeeded']);
    expect(await keepProjectMethodResults('method-job', [0, 1], { ...o.publication, database: o.database })).toEqual([expect.not.stringMatching(/^kept$/), 'kept']);
    expect(o.project.documents[0]!.source).toMatchObject({ tileDocumentId: 'edited-by-hand' });
  });

  it('loses no edit and stores no photo twice when edits, crashes and an older tab interleave with the run', async () => {
    const seen = { edits: 0, crashes: 0, takeovers: 0, removals: 0, kept: 0, refused: 0 };
    for (let seed = 1; seed <= 40; seed++) {
      let state = seed * 7_919;
      const random = (below: number) => { state = (state * 48_271) % 2_147_483_647; return Math.floor(state / 7) % below; };
      const o = await origin();
      const edited = new Map<string, string>(), removed = new Set<string>();
      const runs: Promise<unknown>[] = [];
      let tabs = 0, live = '';
      const start = (older: boolean) => {
        live = `${older ? 'old' : 'new'}-${(++tabs).toString()}`;
        // A slow project read widens the gap between a photo's lease check and its write.
        const getProject = async () => { for (let turns = random(8); turns > 0; turns--) await settle(); return o.project; };
        const tab = o.tab(live, { getProject, ...(older ? { editorGate: undefined } : {}) });
        // A closed tab's own promise never settles; the last tab started always ends the run.
        const run = older ? tab.oldPump() : tab.pump();
        void run.catch(() => undefined);
        runs.push(run);
      };
      start(false);
      for (let step = 0, next = 0; step < 5; step++) {
        await until(() => o.making.length > next || o.locks.holder(RUN_HOST) === null && o.locks.holder(EDITOR) === null);
        const kind = random(5);
        const { documents } = o.project;
        if (kind === 0) {
          // An ordinary save takes neither lock, so it can land at any moment.
          const ref = documents[random(documents.length)]!, head = `hand-${step.toString()}`;
          ref.source = { kind: 'snapshot', tileDocumentId: head, fidelity: 'editable' };
          edited.set(ref.id, head);
          seen.edits++;
        } else if (kind === 1 && tabs < 3) {
          // Its locks go; whatever it was making still finishes and tries to store.
          o.locks.close(live);
          start(false);
          seen.crashes++;
        } else if (kind === 2 && tabs < 3 && live.startsWith('new')) {
          start(true);
          seen.takeovers++;
        } else if (kind === 3 && documents.length > 1) {
          const [gone] = documents.splice(random(documents.length), 1);
          removed.add(gone!.id);
          edited.delete(gone!.id);
          seen.removals++;
        }
        if (random(2) && o.making.length > next) o.making[next++]!.release();
        for (let turns = random(6); turns > 0; turns--) await settle();
      }
      await o.finish(Promise.all(runs));
      const at = `seed ${seed.toString()}`;
      const job = await o.job();
      const { items } = await o.database.listItems('method-job');
      expect(job.status, at).toBe('succeeded');
      expect(items.map(item => item.ordinal), at).toEqual([0, 1, 2]);
      const stored = items.filter(item => item.status === 'succeeded');
      expect(job.batchSummary, at).toMatchObject({ completed: 3, processed: stored.length, skipped: 3 - stored.length, resumeSafety: 'safe' });
      for (const item of items) {
        const candidate = await o.database.readMethodCandidate('method-job', item.ordinal);
        expect(candidate !== null, at).toBe(item.status === 'succeeded');
      }
      const kept = await keepProjectMethodResults('method-job', [0, 1, 2], { ...o.publication, database: o.database });
      items.forEach((item, index) => {
        const mayKeep = item.status === 'succeeded' && !edited.has(item.documentRefId) && !removed.has(item.documentRefId);
        expect(kept[index] === 'kept', at).toBe(mayKeep);
        if (mayKeep) seen.kept++; else seen.refused++;
      });
      for (const [id, head] of edited) {
        expect(o.project.documents.find(ref => ref.id === id)?.source, at).toMatchObject({ tileDocumentId: head });
      }
    }
    expect(Math.min(...Object.values(seen)), JSON.stringify(seen)).toBeGreaterThan(10);
  });

  it('keeps one runner and one document change at a time through 40 shuffled orders, with no deadlock', async () => {
    const o = await origin();
    const tabs = ['a', 'b', 'c'].map(name => o.tab(name));
    for (let seed = 1; seed <= 40; seed++) {
      let state = seed;
      const random = (below: number) => { state = (state * 48_271) % 2_147_483_647; return state % below; };
      let inEditor = 0, inRun = 0, worst = 0;
      const steps = async () => { for (let left = random(4); left >= 0; left--) await settle(); };
      const change = async () => { worst = Math.max(worst, ++inEditor); await steps(); inEditor--; };
      const work = Array.from({ length: 9 }, async () => {
        const tab = tabs[random(tabs.length)]!;
        const kind = random(3);
        await steps();
        if (kind === 0) return tab.editor.runExclusive(change);
        // The runner's own order: run-host, then the editor to claim; a job that drives the editor keeps it.
        return tab.host.runExclusive(async () => {
          worst = Math.max(worst, ++inRun);
          await tab.editor.runExclusive(change);
          await steps();
          inRun--;
        });
      });
      let finished = false;
      void Promise.all(work).then(() => { finished = true; });
      await until(() => finished);
      expect(worst, `seed ${seed.toString()}`).toBe(1);
    }
    expect([o.locks.holder(EDITOR), o.locks.holder(RUN_HOST)]).toEqual([null, null]);
  });
});
