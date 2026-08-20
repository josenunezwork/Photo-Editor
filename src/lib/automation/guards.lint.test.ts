import { ESLint } from 'eslint';
import { beforeAll, describe, expect, it } from 'vitest';

/**
 * The lint tier is what stops the record-guard vocabulary drifting a second time, so the rule that
 * guards it gets the same treatment as any other fail-closed guard in this repo: it is proven to
 * fire on the defect it exists to catch, and proven to stay quiet on everything else.
 *
 * Without this test the rule could silently stop matching — a selector typo, a rename, an ESLint
 * upgrade — and nothing would notice, which is precisely the failure mode IMP56 was written about.
 */
let eslint: ESLint;
beforeAll(() => {
  eslint = new ESLint({ cwd: process.cwd() });
});

const RULE = 'no-restricted-syntax';

async function guardViolations(code: string, filePath: string): Promise<number> {
  const [result] = await eslint.lintText(code, { filePath, warnIgnored: false });
  return (result?.messages ?? []).filter((message) => message.ruleId === RULE).length;
}

const DECLARATION = 'function NAME(value: unknown): value is Record<string, unknown> {\n'
  + "  return value !== null && typeof value === 'object' && !Array.isArray(value);\n}\n"
  + 'export const used = NAME;\n';

const ARROW = 'const NAME = (value: unknown): value is Record<string, unknown> =>\n'
  + "  value !== null && typeof value === 'object' && !Array.isArray(value);\n"
  + 'export const used = NAME;\n';

const BANNED = ['isRecord', 'isPlainRecord', 'isExactDataRecord', 'isPlainObject', 'isPlainRecordContainer', 'ownRecord'];

describe('the record-guard vocabulary rule', () => {
  it.each(BANNED)('rejects a local `function %s` in src', async (name) => {
    expect(await guardViolations(DECLARATION.split('NAME').join(name), 'src/lib/automation/probe.ts')).toBe(1);
  });

  it.each(BANNED)('rejects a local `const %s = () => …` in src', async (name) => {
    // The arrow form is the obvious way around a rule that only matched FunctionDeclaration,
    // so it gets its own selector and its own assertion rather than being assumed covered.
    expect(await guardViolations(ARROW.split('NAME').join(name), 'src/lib/automation/probe.ts')).toBe(1);
  });

  it('rejects a local copy in scripts/, where four of them were found', async () => {
    expect(await guardViolations(DECLARATION.split('NAME').join('isRecord'), 'scripts/probe.ts')).toBe(1);
  });

  it('permits the two modules that ARE the vocabulary', async () => {
    // These define the shared tiers; a rule that fired here would be unsatisfiable.
    expect(await guardViolations(DECLARATION.split('NAME').join('isRecord'), 'src/lib/guards.ts')).toBe(0);
    expect(await guardViolations(DECLARATION.split('NAME').join('isPlainRecord'), 'src/lib/automation/guards.ts')).toBe(0);
    expect(await guardViolations(DECLARATION.split('NAME').join('isExactDataRecord'), 'src/lib/automation/guards.ts')).toBe(0);
  });

  it('permits importing the shared guards, which is the whole point', async () => {
    const code = "import { isRecord } from '@/lib/guards';\n"
      + "import { isExactDataRecord, isPlainRecord } from '@/lib/automation/guards';\n"
      + 'export const all = [isRecord, isPlainRecord, isExactDataRecord];\n';
    expect(await guardViolations(code, 'src/lib/automation/probe.ts')).toBe(0);
  });

  it('does not fire on a differently-named predicate', async () => {
    // `isObjectLike` is deliberately absent from the ban list: IMP56 chose that name for the one
    // guard that lets arrays through, precisely so it reads as "not a record guard". Banning it
    // would punish the fix. An unrelated domain predicate must not trip the rule either.
    expect(await guardViolations(DECLARATION.split('NAME').join('isObjectLike'), 'src/lib/automation/probe.ts')).toBe(0);
    expect(await guardViolations(DECLARATION.split('NAME').join('isLayerRecord'), 'src/lib/automation/probe.ts')).toBe(0);
  });

  it('does not fire on a call to a shared guard that merely shares the name', async () => {
    // Only declarations are banned. Using `isRecord(x)` everywhere is the encouraged state.
    const code = "import { isRecord } from '@/lib/guards';\n"
      + 'export function parse(value: unknown): boolean {\n  return isRecord(value);\n}\n';
    expect(await guardViolations(code, 'src/lib/automation/probe.ts')).toBe(0);
  });
});
