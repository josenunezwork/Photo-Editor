import { readFileSync, readdirSync } from 'node:fs';
import { relative, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * AX17 authority and dormancy boundary, held against the real production graph.
 * The fan-out may traverse local documents and draft an ordinary goal, but it
 * grants no authority, starts no run, and has no mounted entry point in this
 * lane. A future mount must therefore make this explicit import ledger change.
 */
const ROOT = process.cwd();

const SCANNED_MODULES = [
  'src/lib/automation/agent/project/agentProjectFanOutPlan.ts',
  'src/lib/automation/agent/project/agentProjectFanOutLedger.ts',
  'src/lib/automation/agent/project/agentProjectFanOutStore.ts',
  'src/automationRuntime/agentProjectFanOutConductor.ts',
] as const;

const FORBIDDEN_IMPORT_FRAGMENTS = [
  'agentExecutionPolicy',
  'agentProviderTurn',
  'agentToolSurface',
  'agentToolNames',
  'agentTrustPolicy',
  'agentAuthorityProfile',
  'project/jobs',
] as const;

function moduleSource(path: string): string {
  return readFileSync(resolve(ROOT, path), 'utf8');
}

function importSpecifiers(source: string): string[] {
  const specifiers: string[] = [];
  const pattern = /from\s+'([^']+)'|import\s*\(\s*'([^']+)'\s*\)|require\s*\(\s*'([^']+)'\s*\)/g;
  for (let match = pattern.exec(source); match; match = pattern.exec(source)) {
    specifiers.push(match[1] ?? match[2] ?? match[3] ?? '');
  }
  return specifiers;
}

function productionSourceFiles(directory: string): string[] {
  const absolute = resolve(ROOT, directory);
  const files: string[] = [];
  for (const entry of readdirSync(absolute, { withFileTypes: true })) {
    const child = `${directory}/${entry.name}`;
    if (entry.isDirectory()) {
      files.push(...productionSourceFiles(child));
    } else if (/\.(?:ts|tsx)$/.test(entry.name) && !/\.(?:test|spec)\.(?:ts|tsx)$/.test(entry.name)) {
      files.push(child);
    }
  }
  return files;
}

interface ProductionSourceImportIndexEntry {
  readonly path: string;
  readonly specifiers: readonly string[];
}

// This test's importer checks inspect a fixed production tree. Snapshot its raw
// source and regex-derived specifiers once so each target still uses the exact
// same matcher without repeatedly walking and reading all of `src`.
const PRODUCTION_SOURCE_IMPORT_INDEX: readonly ProductionSourceImportIndexEntry[] = Object.freeze(
  productionSourceFiles('src').map((path) => Object.freeze({
    path: relative(ROOT, resolve(ROOT, path)),
    specifiers: Object.freeze(importSpecifiers(moduleSource(path))),
  })),
);

function productionImporters(moduleFragment: string): readonly string[] {
  return PRODUCTION_SOURCE_IMPORT_INDEX
    .filter(({ specifiers }) => specifiers.some((specifier) => specifier.includes(moduleFragment)))
    .map(({ path }) => path)
    .sort();
}

describe('agent project fan-out authority boundary', () => {
  for (const module of SCANNED_MODULES) {
    it(`${module} imports nothing from the execution authority stack`, () => {
      const specifiers = importSpecifiers(moduleSource(module));
      expect(specifiers.length).toBeGreaterThan(0);
      for (const specifier of specifiers) {
        for (const forbidden of FORBIDDEN_IMPORT_FRAGMENTS) {
          expect(specifier, `${module} must not import ${forbidden}`).not.toContain(forbidden);
        }
      }
    });
  }

  it("the plan and ledger parsers enforce the authority 'none' literal", () => {
    for (const module of SCANNED_MODULES.slice(0, 2)) {
      const source = moduleSource(module);
      expect(source, `${module} must reject widened authority`).toContain("if (authority !== 'none') return null;");
      expect(source, `${module} must expose only traversal metadata`).toContain("readonly authority: 'none';");
      expect(source, `${module} must not name a grant`).not.toMatch(/authority[^\n]*'(granted|all|full|session|plan)'/);
    }
  });

  it('the conductor reaches only the ordinary draft mailbox and workspace focus on the agent side', () => {
    const source = moduleSource('src/automationRuntime/agentProjectFanOutConductor.ts');
    expect(source).toContain('publishAgentWorkspaceGoalDraft');
    expect(source).toContain('openAgentWorkspace');
    expect(importSpecifiers(source).filter((specifier) => specifier.includes('agentWorkspace'))).toEqual([
      '@/lib/shell/agentWorkspaceGoalDraft',
      '@/lib/shell/agentWorkspaceLayout',
    ]);
    expect(source).not.toMatch(/\b(?:startAgentRun|prepareAgentRun|executeAgent|grantConsent|approveProposal)\b/);
  });

  it('keeps the conductor and panel dormant with no production importer or mounted entry point', () => {
    expect(productionImporters('agentProjectFanOutConductor')).toEqual([]);
    expect(productionImporters('ProjectFanOutPanel')).toEqual([]);
    expect(productionImporters('agentProjectFanOutStore')).toEqual([
      'src/automationRuntime/agentProjectFanOutConductor.ts',
    ]);
    expect(productionImporters('agentProjectFanOutLedger')).toEqual([
      'src/automationRuntime/agentProjectFanOutConductor.ts',
      'src/lib/automation/agent/project/agentProjectFanOutStore.ts',
      'src/ui/automation/projectFanOut/ProjectFanOutPanel.tsx',
    ]);
    expect(productionImporters('agentProjectFanOutPlan')).toEqual([
      'src/automationRuntime/agentProjectFanOutConductor.ts',
      'src/lib/automation/agent/project/agentProjectFanOutLedger.ts',
    ]);
  });
});
