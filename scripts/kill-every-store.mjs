/**
 * Saves one more thing in every store of `everyStoreBreak.testing.ts` in a real browser, kills the browser with SIGKILL
 * and starts it again. Needs `npx vite --port <port>`. Prints, for each store, how often the thing was still there.
 * node scripts/kill-every-store.mjs <port> <empty profile folder> <rounds> <ms between the save and the kill>
 */
import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { chromium } from 'playwright';

const [port, profile, rounds, wait] = process.argv.slice(2);
const sleep = ms => new Promise(done => setTimeout(done, ms));
const start = async () => {
  const context = await chromium.launchPersistentContext(profile, { headless: true });
  const page = context.pages()[0];
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => document.querySelector('#root')?.children.length, null, { timeout: 60_000 });
  // The app's own start-up work, which puts back what a kill took, is given the time a person needs to reach a list.
  await sleep(2500);
  return { context, page };
};
const kill = async context => {
  const pids = execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' }).split('\n')
    .filter(line => line.includes(`--user-data-dir=${profile}`) && !line.includes('--type=')).map(line => Number(line.trim().split(/\s+/)[0]));
  if (!pids.length) throw new Error('The browser process was not found.');
  for (const pid of pids) process.kill(pid, 'SIGKILL');
  await Promise.race([context.close().catch(() => {}), sleep(1500)]);
  await sleep(400);
};
const TABLE = '/src/lib/platform/everyStoreBreak.testing.ts';
const kept = new Map(); const said = new Map();
let { context, page } = await start();
for (let round = 0; round < Number(rounds); round += 1) {
  const mark = `r${round}`;
  const told = await page.evaluate(async ([table, mark]) => {
    const { STORE_ROWS } = await import(table);
    const windows = await Promise.all(STORE_ROWS.map(row => row.open()));
    return Promise.all(STORE_ROWS.map(async (row, at) => [row.key, await windows[at].save(mark)]));
  }, [TABLE, mark]);
  await sleep(Number(wait));
  await kill(context);
  ({ context, page } = await start());
  const found = await page.evaluate(async ([table, mark]) => {
    const { STORE_ROWS } = await import(table);
    return Promise.all(STORE_ROWS.map(async row => [row.key, await row.has(mark)]));
  }, [TABLE, mark]);
  for (const [key, yes] of told) said.set(key, (said.get(key) ?? 0) + (yes ? 1 : 0));
  for (const [key, yes] of found) kept.set(key, (kept.get(key) ?? 0) + (yes ? 1 : 0));
}
await context.close();
rmSync(profile, { recursive: true, force: true });
for (const [key, times] of said) console.log(`${key} | said saved ${times} | kept ${kept.get(key)} of ${rounds}`);
