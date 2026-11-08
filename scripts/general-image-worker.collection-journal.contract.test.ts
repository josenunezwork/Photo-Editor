import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('./general-image-worker.ts', import.meta.url), 'utf8');

describe('General Image launcher collection journal lifecycle', () => {
  it('opens a separate fixed operator app-state journal before injecting service options', () => {
    expect(source).toContain("import { openCollectionJournal } from './generalImageWorker/collectionJournal'");
    expect(source).toContain("openCollectionJournal(join(homedir(), 'Library', 'Application Support', 'GIMPshop Web', 'collection-journal', 'journal.jsonl'))");
    expect(source).toContain("openCohortJournal(join(homedir(), 'Library', 'Application Support', 'GIMPshop Web', 'cohort-journal', 'journal.jsonl'))");
    const collectionIndex = source.indexOf('const collectionJournal =');
    const serviceIndex = source.indexOf('const service = createGeneralImageWorkerService({');
    const serviceEnd = source.indexOf('});', serviceIndex);
    const listenIndex = source.indexOf('await service.listen()');
    expect(collectionIndex).toBeGreaterThan(-1);
    expect(serviceIndex).toBeGreaterThan(collectionIndex);
    expect(serviceEnd).toBeGreaterThan(serviceIndex);
    expect(listenIndex).toBeGreaterThan(serviceIndex);
    const serviceSetup = source.slice(serviceIndex, serviceEnd + 3);
    expect(serviceSetup).toMatch(/\bworkerId,\s*cohortJournal,\s*collectionJournal(?:\s*,|\s*\})/u);
    expect(source).not.toMatch(/stringArgument\(['"]--(?:collection|journal)/);
  });

  it('keeps unavailable collection durability absent and never replaces it with cohort state', () => {
    const collectionSetup = source.slice(source.indexOf('const collectionJournal ='), source.indexOf('const service ='));
    expect(collectionSetup).toContain('.catch(() => {');
    expect(collectionSetup).toContain('return undefined;');
    expect(collectionSetup).not.toMatch(/catch\s*\([^)]*error|\.message|\.stack|JSON\.stringify|return cohortJournal/);
  });

  it('closes both journals after worker settlement and catches cleanup failures', () => {
    expect(source).toContain('const serviceResults = await Promise.allSettled([Promise.resolve().then(() => service.close())]);');
    expect(source).toContain('const journalResults = await Promise.allSettled([Promise.resolve().then(() => cohortJournal?.close()), Promise.resolve().then(() => collectionJournal?.close())]);');
    expect(source.indexOf('const serviceResults =')).toBeLessThan(source.indexOf('const journalResults ='));
    expect(source).toContain("[...serviceResults, ...journalResults].some(result => result.status === 'rejected')");
    expect(source).toContain('try { await closeWorkerResources(); }');
    expect(source).toContain('void closeWorkerResources().then(() => { process.exit(0); }).catch(');
    expect(source).toContain('if (stopping) return;');
  });

  it('retains exactly one launcher credential resolution', () => {
    expect(source.match(/await generalImageLauncherCredentials\(/g)).toHaveLength(1);
    expect(source).not.toMatch(/getCachedSessionCredentials\(|getSessionCredentials\(|readKeychain\(/);
  });
});
