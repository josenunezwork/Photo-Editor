import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * Staging a plan is not running one. The plan fold inherits the proposal
 * mapper's whole authority boundary and must add nothing to it: no store, no
 * executor, no execution gate, no exact publication, no runtime preview
 * coordinator, no disposable branch, no receipt or witness.
 *
 * The fold is the module most likely to acquire one of those by accident,
 * because "apply every step and show me the result" is one careless import
 * away from "apply every step". This is the structural proof that it is not.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC_ROOT = path.resolve(here, '../../../../..', 'src');
const ENTRY = path.join(SRC_ROOT, 'lib/automation/agent/review/agentPlanPreviewDocument.ts');

function resolveSpecifier(specifier: string, from: string): string | null {
  const base = specifier.startsWith('@/')
    ? path.join(SRC_ROOT, specifier.slice(2))
    : specifier.startsWith('.')
      ? path.resolve(path.dirname(from), specifier)
      : null;
  if (base === null) return null;
  for (const candidate of [`${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts'), path.join(base, 'index.tsx'), base]) {
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // Not this candidate.
    }
  }
  return null;
}

function transitiveGraph(entry: string): readonly string[] {
  const seen = new Set<string>();
  const stack = [entry];
  while (stack.length > 0) {
    const file = stack.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const source = readFileSync(file, 'utf8');
    const specifiers = [
      ...source.matchAll(/\bfrom\s+['"]([^'"]+)['"]/gu),
      ...source.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/gu),
    ].map((match) => match[1]!);
    for (const specifier of specifiers) {
      const resolved = resolveSpecifier(specifier, file);
      if (resolved !== null) stack.push(resolved);
    }
  }
  return [...seen].map((file) => path.relative(SRC_ROOT, file).split(path.sep).join('/')).sort();
}

const graph = transitiveGraph(ENTRY);
/**
 * Code only. The place a banned name is most likely to appear is the comment
 * explaining why it is banned, and a guard that fires on its own documentation
 * teaches people to delete the explanation (`src/test/agentRunRegionMembership.ts`
 * records the same precedent for the region-mount scanner).
 */
const foldSource = readFileSync(ENTRY, 'utf8')
  .replace(/\/\*[\s\S]*?\*\//gu, (block) => block.replace(/[^\n]/gu, ' '))
  .replace(/^[ \t]*\/\/.*$/gmu, (line) => line.replace(/./gu, ' '));

describe('agentPlanPreviewDocument authority boundary', () => {
  it('never reaches the store, an executor, the gate, publication, the coordinator, or a witness', () => {
    const banned = [
      'state/editorStore',
      'executionGate',
      'agentExactStoreCommand',
      'agentCommitWitness',
      'agentMutationCheckpoint',
      'proposalPreviewCoordinator',
      'agentEffectExecution',
      'agentAdjustmentExecution',
      'agentLayerExecution',
      'withRevertedDocumentState',
      'canvasPort',
    ] as const;

    for (const module of graph) {
      for (const fragment of banned) {
        expect(module, `plan staging must not reach ${fragment}`).not.toContain(fragment);
      }
    }
  });

  it('crosses into the execution topic only through the pure canonical-after validator', () => {
    expect(graph.filter((module) => module.includes('/execution/'))).toEqual([
      'lib/automation/agent/execution/agentCanonicalDocumentAfter.ts',
    ]);
  });

  it('never reaches automationRuntime or any UI module', () => {
    for (const module of graph) {
      expect(module, 'the plan fold is UI-neutral').not.toMatch(/^(automationRuntime|ui)\//u);
    }
  });

  it('derives every step through the one shared mapper and repeats none of its rules', () => {
    expect(foldSource).toContain('deriveAgentProposalPreviewDocumentV1(staged, requests[index]!)');
    // Re-implementing any family's parser or binding check here would let the
    // staged frame and the committed edit disagree about the same proposal.
    for (const token of [
      'parseAgent',
      'isCanonicalAgentDocumentAfter',
      'AfterDocumentV1',
      'BindingV1',
    ] as const) {
      expect(foldSource, `the fold must not re-derive ${token}`).not.toContain(token);
    }
  });

  it('has no executor fallback: a rejection is terminal for display', () => {
    for (const token of [
      'requestPreview',
      'executeAgent',
      'executeExactAgentDocumentCommand',
      'commitDocumentChange',
      'withRevertedDocumentState',
      'snapshotComposite',
      'getState',
      'useEditorStore',
    ] as const) {
      expect(foldSource, `plan staging must not reference ${token}`).not.toContain(token);
    }
  });
});
