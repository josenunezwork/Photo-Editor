import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('./general-image-worker.ts', import.meta.url), 'utf8');

describe('General Image launcher collection journal lifecycle', () => {
  it('isolates alternate ports from the default worker containers and journal', () => {
    expect(source).not.toContain('if (port !== 48732) throw');
    expect(source).toContain('...(port === 48732 ? {} : { namespace: `engine-${port}` })');
    expect(source).toContain([
      'const stateDirectory = port === 48732',
      "  ? join(homedir(), 'Library', 'Application Support', 'GIMPshop Web')",
      "  : join(process.cwd(), '.artifacts', 'image-engine', String(port));",
    ].join('\n'));
    expect(source).toContain('port < 1 || port > 65535');
  });
  it('opens separate fixed operator and alternate-port journals before injecting service options', () => {
    expect(source).toContain("import { openCollectionJournalState } from './generalImageWorker/collectionJournalState'");
    expect(source).toContain([
      'const collectionJournalState = await openCollectionJournalState(port === 48732',
      "  ? join(stateDirectory, 'collection-journal', 'journal.jsonl')",
      "  : join(stateDirectory, 'collection-journal.jsonl'));",
    ].join('\n'));
    // The retired Set journal is neither opened nor removed; a file left from an earlier worker stays untouched.
    expect(source).not.toMatch(/cohort/i);
    const collectionIndex = source.indexOf('const collectionJournalState =');
    const serviceIndex = source.indexOf('const service = createGeneralImageWorkerService({');
    const serviceEnd = source.indexOf('});', serviceIndex);
    const listenIndex = source.indexOf('await service.listen()');
    expect(collectionIndex).toBeGreaterThan(-1);
    expect(serviceIndex).toBeGreaterThan(collectionIndex);
    expect(serviceEnd).toBeGreaterThan(serviceIndex);
    expect(listenIndex).toBeGreaterThan(serviceIndex);
    const serviceSetup = source.slice(serviceIndex, serviceEnd + 3);
    expect(serviceSetup).toMatch(/\bworkerId,\s*collectionJournalState(?:\s*,|\s*\})/u);
    expect(source).not.toMatch(/stringArgument\(['"]--(?:collection|journal)/);
  });

  it('keeps unavailable collection durability absent and never replaces it', () => {
    const collectionSetup = source.slice(source.indexOf('const collectionJournalState ='), source.indexOf('const service ='));
    // Only the person's click in the app sets a damaged record aside; starting the engine never does.
    expect(collectionSetup).toContain('if (!collectionJournalState.journal()) process.stderr.write(');
    expect(source).not.toMatch(/setAside/);
    expect(collectionSetup).not.toMatch(/catch\s*\([^)]*error|\.message|\.stack|JSON\.stringify/);
  });

  it('closes the collection journal after worker settlement and catches cleanup failures', () => {
    expect(source).toContain('const serviceResults = await Promise.allSettled([Promise.resolve().then(() => service.close()), workerStartup.dockerReadiness]);');
    expect(source).toContain('const journalResults = await Promise.allSettled([Promise.resolve().then(() => collectionJournalState.close())]);');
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
