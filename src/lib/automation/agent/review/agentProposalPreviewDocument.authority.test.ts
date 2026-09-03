import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * A preview derivation is not an execution. The proof is structural rather
 * than behavioural: the mapper's whole transitive import graph must be unable
 * to reach the store, an executor, the execution gate, exact publication, the
 * runtime preview coordinator, the disposable branch, or a receipt/witness.
 *
 * A broad `catch => requestPreview()` is the failure mode this guards: it would
 * reacquire the very branch and gate CR1 retires, and could turn a semantic
 * refusal into a temporary mutation.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC_ROOT = path.resolve(here, '../../../../..', 'src');
const ENTRY = path.join(SRC_ROOT, 'lib/automation/agent/review/agentProposalPreviewDocument.ts');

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
const mapperSource = readFileSync(ENTRY, 'utf8');

describe('agentProposalPreviewDocument authority boundary', () => {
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
        expect(module, `preview derivation must not reach ${fragment}`).not.toContain(fragment);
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
      expect(module, 'the mapper is UI-neutral').not.toMatch(/^(automationRuntime|ui)\//u);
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
      expect(mapperSource, `mapper must not reference ${token}`).not.toContain(token);
    }
  });
});
