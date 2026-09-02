import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * The Assignment authority boundary, held as a source-text scan (ADR 0058).
 *
 * An Assignment is a container, not a grant. The modules that hold, persist,
 * and hand off the record must be structurally unable to reach the execution
 * stack: no import of the policy, the provider turn, the tool surface, trust,
 * authority profiles, or the Jobs coordinator, and `'none'` must remain the
 * only accepted `executionAuthority` value.
 *
 * The scan reads the real production files by path — never a fixture.
 */
const ROOT = process.cwd();

const SCANNED_MODULES = [
  'src/lib/automation/agent/delegation/agentAssignmentRecord.ts',
  'src/lib/automation/agent/delegation/agentAssignmentStore.ts',
  'src/automationRuntime/agentAssignmentSegmentBridge.ts',
] as const;

const FORBIDDEN_IMPORT_FRAGMENTS = [
  'agentExecutionPolicy',
  'agentProviderTurn',
  'agentToolSurface',
  'agentTrustPolicy',
  'agentAuthorityProfile',
  'agentOperationAllowlist',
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

describe('agent assignment authority boundary', () => {
  for (const module of SCANNED_MODULES) {
    it(`${module} imports nothing from the execution stack`, () => {
      const specifiers = importSpecifiers(moduleSource(module));
      expect(specifiers.length).toBeGreaterThan(0);
      for (const specifier of specifiers) {
        for (const forbidden of FORBIDDEN_IMPORT_FRAGMENTS) {
          expect(specifier, `${module} must not import ${forbidden}`).not.toContain(forbidden);
        }
      }
    });
  }

  it("the record parser enforces the executionAuthority 'none' literal", () => {
    const source = moduleSource('src/lib/automation/agent/delegation/agentAssignmentRecord.ts');
    // The parse-time guard, not merely the type: removing or widening it is
    // the mutation this assertion exists to catch.
    expect(source).toContain("if (executionAuthority !== 'none') return null;");
    // The schema states the literal so the shape cannot express a grant.
    expect(source).toContain("readonly executionAuthority: 'none';");
    // No second authority vocabulary: 'none' is the only authority literal
    // the module ever names.
    expect(source).not.toMatch(/executionAuthority[^\n]*'(granted|all|full|session|plan)'/);
  });

  it('the bridge reaches exactly two effects: the goal-draft mailbox and workspace focus', () => {
    const source = moduleSource('src/automationRuntime/agentAssignmentSegmentBridge.ts');
    expect(source).toContain('publishAgentWorkspaceGoalDraft');
    expect(source).toContain('openAgentWorkspace');
    const specifiers = importSpecifiers(source);
    expect(specifiers).toEqual([
      '@/lib/shell/agentWorkspaceGoalDraft',
      '@/lib/shell/agentWorkspaceLayout',
      '@/lib/automation/agent/delegation/agentAssignmentRecord',
      '@/lib/automation/agent/delegation/agentAssignmentStore',
    ]);
  });

  it('the store writes only under its gimpshop:-prefixed key', () => {
    const source = moduleSource('src/lib/automation/agent/delegation/agentAssignmentStore.ts');
    expect(source).toContain("export const AGENT_ASSIGNMENT_STORAGE_KEY = 'gimpshop:agentAssignments';");
    // Every storage access goes through the one exported key: no other string
    // literal is ever passed to the storage API.
    expect(source).not.toMatch(/(?:setItem|getItem|removeItem)\(\s*'/);
  });
});
