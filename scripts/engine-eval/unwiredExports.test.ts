import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  buildCensus, isRefusedPath, LEDGER_PATH, parseAddedLines, parseLedger, readTrackedSources,
  type Census, type ExportClass, type LedgerRow,
} from './unwiredExports';

const G = 'src/lib/automation/generalImage/';
const classOf = (census: Census, symbol: string): ExportClass | undefined => census.exports.find(entry => entry.symbol === symbol)?.class;
const classes = (files: Record<string, string>, symbols: readonly string[]): (ExportClass | undefined)[] => {
  const census = buildCensus(files, []);
  return symbols.map(symbol => classOf(census, symbol));
};

describe('unwiredExports classes', () => {
  it('gives each importer kind its class', () => {
    const files = {
      [`${G}a.ts`]: [
        'export function inSrc() { return 1; }',
        'export const inWorker = 2;',
        'export class InCli {}',
        'export enum Internal { A }',
        'export const internalUser = Internal.A;',
        'export function testsOnly() {}',
        'export function nobody() {}',
        'export type Shape = { a: number };',
        'export interface Thing { b: string }',
      ].join('\n'),
      'src/ui/panel.tsx': `import { inSrc } from '@/lib/automation/generalImage/a';\nexport const P = () => inSrc();`,
      'scripts/generalImageWorker/service.ts': `import { inWorker } from '../../src/lib/automation/generalImage/a';\nconsole.log(inWorker);`,
      'scripts/catalogue/run.ts': `import { InCli } from '@/lib/automation/generalImage/a';\nnew InCli();`,
      [`${G}a.test.ts`]: `import { testsOnly, Internal } from './a';\ntestsOnly(); Internal.A;`,
    };
    const census = buildCensus(files, []);
    expect(['inSrc', 'inWorker', 'InCli', 'Internal', 'testsOnly', 'nobody'].map(symbol => classOf(census, symbol)))
      .toEqual(['production-src', 'production-worker', 'cli-or-eval', 'internal-and-tests', 'tests-only', 'none']);
    expect(classOf(census, 'Shape')).toBeUndefined();
    expect(classOf(census, 'Thing')).toBeUndefined();
    expect(census.unjudged.map(row => row.symbol)).toEqual(['internalUser', 'testsOnly', 'nobody']);
  });

  it('follows a re-export through index.ts; the re-export alone is not a use', () => {
    const base = {
      [`${G}sources/impl.ts`]: 'export function viaIndex() {}',
      [`${G}sources/index.ts`]: `export { viaIndex } from './impl';`,
      [`${G}sources/x.test.ts`]: `import { viaIndex } from './index';\nviaIndex();`,
    };
    expect(classes(base, ['viaIndex'])).toEqual(['tests-only']);
    expect(classes({ ...base, 'src/ui/x.ts': `import { viaIndex } from '@/lib/automation/generalImage/sources';\nviaIndex();` }, ['viaIndex']))
      .toEqual(['production-src']);
  });

  it('follows an export * barrel consumed by production', () => {
    const files = {
      [`${G}collection/protocol.ts`]: 'export const starred = 1;\nexport const unstarred = 2;',
      [`${G}collection/barrel.ts`]: `export * from './protocol';`,
      'src/automationRuntime/generalImage/user.ts': `import { starred } from '@/lib/automation/generalImage/collection/barrel';\nstarred;`,
    };
    expect(classes(files, ['starred', 'unstarred'])).toEqual(['production-src', 'none']);
  });

  it('follows a renamed re-export outside the trees whose consumer never names the tree', () => {
    const files = {
      [`${G}money.ts`]: 'export function formatCost() {}',
      'src/ui/automation/money.ts': `export { formatCost as formatMoney } from '@/lib/automation/generalImage/money';`,
      'src/ui/automation/copy.ts': `export { formatMoney as moneyLine } from './money';`,
      'src/ui/canvas/partner/set.ts': `import { moneyLine } from '../../automation/copy';\nmoneyLine();`,
    };
    expect(classes(files, ['formatCost'])).toEqual(['production-src']);
  });

  it('reads a destructured await import as named imports, an undestructured one as dynamic, and ignores typeof import', () => {
    const files = {
      [`${G}roleProgram.ts`]: 'export function compile() {}\nexport function other() {}',
      [`${G}lazy.ts`]: 'export function anything() {}',
      [`${G}typed.ts`]: 'export function typedOnly() {}',
      'scripts/catalogue/methodRun.ts': [
        'export async function run() {',
        `  const { compile } = await import('@/lib/automation/generalImage/roleProgram');`,
        '  compile();',
        `  return import('@/lib/automation/generalImage/lazy');`,
        '}',
        `type T = typeof import('@/lib/automation/generalImage/typed');`,
      ].join('\n'),
    };
    expect(classes(files, ['compile', 'other', 'anything', 'typedOnly'])).toEqual(['cli-or-eval', 'none', 'dynamic', 'none']);
  });

  it('lists a Test-only: JSDoc or a ForTest name as declared-test-only, never a gap', () => {
    const files = {
      [`${G}shadow.ts`]: '/** Test-only: the whole-frame reference. */\nexport function wholeFrame() {}\nexport const sizeForTest = 3;',
      [`${G}shadow.test.ts`]: `import { wholeFrame, sizeForTest } from './shadow';\nwholeFrame(); sizeForTest;`,
    };
    const census = buildCensus(files, []);
    expect([classOf(census, 'wholeFrame'), classOf(census, 'sizeForTest')]).toEqual(['declared-test-only', 'declared-test-only']);
    expect(census.unjudged).toEqual([]);
  });

  it('refuses photo, artefact and held-out paths', () => {
    expect(['tests/fixtures/photos/a.ts', 'scripts/.artifacts/x.ts', 'scripts/heldout/a.ts', 'src/hold-out.ts', 'scripts/HOLD_OUT/x.ts']
      .map(isRefusedPath)).toEqual([true, true, true, true, true]);
    expect(isRefusedPath(`${G}a.ts`)).toBe(false);
    const census = buildCensus({ 'scripts/held_out/a.ts': `import { a } from '../../${G}a';\na();`, [`${G}a.ts`]: 'export function a() {}' }, []);
    expect(census.refused).toEqual(['scripts/held_out/a.ts']);
    expect(classOf(census, 'a')).toBe('none');
  });
});

describe('unwiredExports ledger', () => {
  const files = {
    [`${G}m.ts`]: 'export function judgedGap() {}\nexport function unjudgedGap() {}\nexport function nowWired() {}\nexport type OnlyAType = number;',
    'scripts/generalImageWorker/w.ts': `import { nowWired } from '@/lib/automation/generalImage/m';\nnowWired();`,
  };
  const row = (symbol: string, decision: LedgerRow['decision'] = 'delete'): LedgerRow => ({ symbol, file: `${G}m.ts`, decision, reason: 'r' });

  it('sorts gaps into judged and unjudged, flags stale rows and rejects type rows', () => {
    const census = buildCensus(files, [row('judgedGap'), row('nowWired', 'wire'), row('OnlyAType'), row('vanished')]);
    expect(census.judged.map(gap => [gap.symbol, gap.decision])).toEqual([['judgedGap', 'delete']]);
    expect(census.unjudged.map(gap => gap.symbol)).toEqual(['unjudgedGap']);
    expect(census.ledgerStale.map(({ row: stale, problem }) => [stale.symbol, problem]))
      .toEqual([['nowWired', 'no longer a gap (production-worker)'], ['vanished', 'export no longer exists']]);
    expect(census.ledgerRejected.map(({ row: rejected, problem }) => [rejected.symbol, problem]))
      .toEqual([['OnlyAType', 'not a value export (type or interface)']]);
  });

  it('reports rows added and removed since a previous census', () => {
    const census = buildCensus(files, [], { previousGaps: [`${G}m.ts#nowWired`, `${G}m.ts#judgedGap`] });
    expect(census.previousAdded).toEqual([`${G}m.ts#unjudgedGap`]);
    expect(census.previousRemoved).toEqual([`${G}m.ts#nowWired`]);
  });
});

describe('unwiredExports --since', () => {
  it('lists the gaps whose declaration line the diff added', () => {
    const diff = [
      `diff --git a/${G}m.ts b/${G}m.ts`,
      `--- a/${G}m.ts`,
      `+++ b/${G}m.ts`,
      '@@ -1,0 +2,2 @@',
      '+export function fresh() {}',
      '+export function freshWired() {}',
      '@@ -5 +7 @@',
      '-old',
      '+export const later = 1;',
    ].join('\n');
    const added = parseAddedLines(diff);
    expect([...added.get(`${G}m.ts`)!]).toEqual([2, 3, 7]);
    const census = buildCensus({
      [`${G}m.ts`]: 'export function old() {}\nexport function fresh() {}\nexport function freshWired() {}\n\n\n\nexport const later = 1;',
      'src/ui/u.ts': `import { freshWired } from '@/lib/automation/generalImage/m';\nfreshWired();`,
    }, [], { addedLines: added, sinceRevision: 'main' });
    expect(census.sinceAdded?.map(gap => gap.symbol)).toEqual(['fresh', 'later']);
  });
});

describe('unwiredExports on the real tree', () => {
  it('classifies the brief\'s named exports and keeps the committed ledger clean', () => {
    const started = Date.now();
    const ledger = parseLedger(readFileSync(LEDGER_PATH, 'utf8'));
    const census = buildCensus(readTrackedSources(), ledger);
    console.log(`unwiredExports real tree: ${census.files} files, ${census.exports.length} exports, ${Date.now() - started} ms`);
    for (const symbol of ['steerProgramStrength', 'findPaidEligibleConfirmedLayerIds', 'generalImageCycleFits', 'formatPartialApplicationCriticFeedback']) {
      expect([symbol, classOf(census, symbol)]).toEqual([symbol, 'tests-only']);
    }
    expect(classOf(census, 'evaluatePaidEligibleMarks')).toBe('production-src');
    expect(classOf(census, 'steerProgramStrengthFromBase')).toBe('production-src');
    expect(['production-src', 'production-worker']).toContain(classOf(census, 'measureGeneralImagePartialApplication'));
    const compile = census.exports.find(entry => entry.symbol === 'compileMethodV6ToRoleProgram');
    expect(compile && !compile.gap && compile.class !== 'dynamic').toBe(true);
    expect(classOf(census, 'proposeLayerCandidatesPruned')).toBe('internal-and-tests');
    expect(census.ledgerRejected).toEqual([]);
    expect(census.ledgerStale).toEqual([]);
    expect(census.judged).toHaveLength(ledger.length);
  }, 300_000);
});
