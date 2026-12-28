/**
 * The second count of old prints, as a person sees them: would you frame it? Takes the pictures `old.ts --out <folder>` wrote, puts each print
 * (as it fits into a window of 1440 × 900, and beside it one place at 100 percent) before, after and undamaged under numbers in mixed order, and
 * keeps which is which in a file of its own until the answers are in. Nothing leaves this computer.
 *   npx vite-node scripts/score/oldFrame.ts -- --from <folder> --out <folder>              writes 001.jpg … and key.json, which is not to be read
 *   npx vite-node scripts/score/oldFrame.ts -- --out <folder> --yes 1,4,7                  the numbers that would be framed: prints the count
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { headlessLaunchOptions } from '../headlessBrowser/launchOptions.mjs';
import { oldCases } from './oldCases';

const option = (name: string): string | undefined => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1]; };
const from = option('--from'), out = option('--out'), yes = option('--yes');
if (!out) throw new Error('Name a folder with --out.');

interface Shown { readonly key: string; readonly which: 'was' | 'damaged' | 'now' }
const WHICH = ['was', 'damaged', 'now'] as const;

if (yes !== undefined) {
  const kinds = new Map(oldCases().map(({ key, kind }) => [key, kind])), shown = JSON.parse(readFileSync(join(out, 'key.json'), 'utf8')) as Shown[], framed = new Set(yes.split(',').map(Number)), kindOf = (key: string): string => kinds.get(key) ?? '';
  const part = (some: readonly (Shown & { isFramed: boolean })[], which: Shown['which']): string => { const own = some.filter((one) => one.which === which); return `${String(own.filter(({ isFramed }) => isFramed).length)}/${String(own.length)}`; };
  const all = shown.map((one, i) => ({ ...one, isFramed: framed.has(i + 1) }));
  for (const { key, isFramed } of all.filter(({ which }) => which === 'now').sort((a, b) => a.key.localeCompare(b.key, 'en', { numeric: true }))) console.log(`${isFramed ? 'yes' : 'no '} ${key}`);
  for (const kind of [...new Set(all.map(({ key }) => kindOf(key))), '']) {
    const some = kind ? all.filter(({ key }) => kindOf(key) === kind) : all;
    console.log(`${(kind || 'all').padEnd(24)} mended ${part(some, 'now')}  damaged ${part(some, 'damaged')}  undamaged ${part(some, 'was')}`);
  }
} else {
  if (!from) throw new Error('Name the folder of old.ts with --from.');
  mkdirSync(out, { recursive: true });
  const shown: Shown[] = readdirSync(from).filter((name) => name.endsWith('-near-now.jpg')).flatMap((name) => WHICH.map((which) => ({ key: name.slice(0, -'-near-now.jpg'.length), which })));
  for (let i = shown.length - 1; i > 0; i -= 1) { const j = Math.floor(Math.random() * (i + 1)); [shown[i], shown[j]] = [shown[j]!, shown[i]!]; }
  const browser = await chromium.launch(headlessLaunchOptions({})), page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const inline = (name: string): string => `data:image/jpeg;base64,${readFileSync(join(from, name)).toString('base64')}`;
  for (const [i, { key, which }] of shown.entries()) {
    await page.setContent(`<body style="margin:0;background:#777;display:flex;gap:16px;align-items:center;justify-content:center;height:100vh"><img src="${inline(`${key}-${which}.jpg`)}" style="max-width:760px;max-height:880px"><img src="${inline(`${key}-near-${which}.jpg`)}">`);
    await page.screenshot({ path: join(out, `${String(i + 1).padStart(3, '0')}.jpg`), type: 'jpeg', quality: 92 });
  }
  await browser.close();
  writeFileSync(join(out, 'key.json'), JSON.stringify(shown));
  console.log(`${String(shown.length)} pictures`);
}
