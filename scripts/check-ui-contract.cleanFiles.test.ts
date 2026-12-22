import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { buildRules, BUSY_DISABLED_BACKLOG, collectUiContractViolations, collectUiContractViolationsAsync, readTailwindConfigSource, type Rule } from './check-ui-contract';
import { openCleanFiles } from './clean-files';

const folders: string[] = [];
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }); });

function checkout(): string {
  const root = mkdtempSync(join(tmpdir(), 'clean-files-'));
  folders.push(root);
  for (const [file, text] of [['scripts/check.ts', "import './rules';"], ['scripts/rules.ts', 'export const rule = 1;']]) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  return root;
}
const open = (root: string) => openCleanFiles(root, 'check', ['scripts/check.ts']);

describe('the record of clean files', () => {
  it('knows a file by its path and text, and forgets one a run did not ask about', () => {
    const root = checkout();
    const first = open(root);
    first.add('a.ts', 'text');
    first.add('b.ts', 'text');
    first.save();
    const second = open(root);
    expect([second.has('a.ts', 'text'), second.has('a.ts', 'other'), second.has('c.ts', 'text')]).toEqual([true, false, false]);
    second.save();
    expect([open(root).has('a.ts', 'text'), open(root).has('b.ts', 'text')]).toEqual([true, false]);
  });

  it('starts empty when the checker, anything it imports or the installed packages change', () => {
    for (const [file, text] of [['scripts/check.ts', "import './rules'; // changed"], ['scripts/rules.ts', 'export const rule = 2;'], ['package-lock.json', '{}']]) {
      const root = checkout();
      const record = open(root);
      record.add('a.ts', 'text');
      record.save();
      expect(open(root).has('a.ts', 'text')).toBe(true);
      writeFileSync(join(root, file), text);
      expect(open(root).has('a.ts', 'text')).toBe(false);
    }
  });
});

describe('the contract check with a record', () => {
  const config = readTailwindConfigSource();
  const backlogged = Object.keys(BUSY_DISABLED_BACKLOG)[0]!;
  const marked: Rule = { rule: 'marked', pattern: /MARK/, extensions: ['.ts'], backlog: { 'src/ui/listed.ts': 1, 'src/ui/emptied.ts': 1 } };
  const rules = [...buildRules(config), marked];
  const files = [
    { file: 'src/ui/Clean.tsx', source: 'export const Clean = () => <div className="bg-panel">Hello</div>;' },
    { file: 'src/ui/Dead.tsx', source: 'export const Dead = () => <div className="bg-nonexistent">Hello</div>;' },
    { file: 'src/ui/lineCopy.ts', source: 'export const text = `${count} nested layers`;' },
    { file: 'src/ui/listed.ts', source: '// one\nexport const listed = "MARK";' },
    { file: 'src/ui/emptied.ts', source: 'export const emptied = 1;' },
    // Holds none of the sites its backlog records, so the ratchet must speak on every run.
    { file: backlogged, source: 'export const Emptied = () => <div className="bg-panel">Hello</div>;' },
  ];

  it('reports the same violations cold, warm and without a record, and reads again only what has a site', async () => {
    const expected = collectUiContractViolations(rules, files, config);
    expect(expected.map(violation => violation.file)).toEqual(expect.arrayContaining(['src/ui/Dead.tsx', 'src/ui/lineCopy.ts', 'src/ui/emptied.ts', backlogged]));
    const root = checkout();
    for (let run = 0; run < 4; run++) {
      const known = open(root);
      expect(run % 2 ? await collectUiContractViolationsAsync(rules, files, config, known) : collectUiContractViolations(rules, files, config, known)).toEqual(expected);
      known.save();
    }
    const known = open(root);
    expect(files.filter(({ file, source }) => known.has(file, source)).map(({ file }) => file)).toEqual(['src/ui/Clean.tsx', 'src/ui/emptied.ts', backlogged]);
  });

  it('reads a clean file again once it changes', () => {
    const root = checkout();
    const first = open(root);
    expect(collectUiContractViolations(rules, [files[0]!], config, first).filter(({ file }) => file === files[0]!.file)).toEqual([]);
    first.save();
    const changed = { file: files[0]!.file, source: files[1]!.source };
    expect(collectUiContractViolations(rules, [changed], config, open(root))).toEqual(collectUiContractViolations(rules, [changed], config));
    expect(collectUiContractViolations(rules, [changed], config, open(root)).some(({ file }) => file === changed.file)).toBe(true);
  });
});
