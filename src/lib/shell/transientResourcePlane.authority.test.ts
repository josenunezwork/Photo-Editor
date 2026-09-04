import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

/**
 * `transientResourcePlane.ts` is eager: `CanvasView` imports it directly, in
 * the same position and for the same reason its CR1 sibling is eager. It is
 * therefore the one CR7 module that must stay caller-agnostic and store-free —
 * a resource seam that learned who was calling it would be an execution edge
 * from the eager Canvas into the on-demand graph, which is exactly the
 * boundary the whole program is written around.
 */
const source = readFileSync(new URL('./transientResourcePlane.ts', import.meta.url), 'utf8');

const importSpecifiers = [
  ...source.matchAll(/\bfrom\s+['"]([^'"]+)['"]/gu),
  ...source.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/gu),
].map((match) => match[1]!);

describe('transientResourcePlane neutrality', () => {
  it('imports only the two model modules it validates against', () => {
    expect([...importSpecifiers].sort()).toEqual([
      '@/model/Document',
      '@/model/Layer',
    ]);
  });

  it('reaches no store, executor, execution gate, receipt, witness, or runtime module', () => {
    const bannedSpecifierFragments = [
      '@/state/',
      '@/automationRuntime',
      '@/ui/automation/agentRun',
      '@/lib/automation/agent/',
      'editorStore',
      'executionGate',
      'agentExactStoreCommand',
      'agentCommitWitness',
      'agentMutationCheckpoint',
      'react',
    ] as const;

    for (const fragment of bannedSpecifierFragments) {
      for (const specifier of importSpecifiers) {
        expect(specifier, `must not import ${fragment}`).not.toContain(fragment);
      }
    }
  });

  it('carries no caller, automation, or provider vocabulary', () => {
    // The same inventory CR1's neutral seam is held to. A resource plane that
    // names its first caller is a plane the next caller cannot reuse, and the
    // static-import gate reads names.
    const bannedTokens = ['agent', 'Agent', 'automation', 'Automation', 'provider', 'proposal', 'Proposal', 'circle', 'Circle'] as const;

    for (const token of bannedTokens) {
      expect(source, `neutral seam must not mention ${token}`).not.toContain(token);
    }
  });

  it('never writes the store, history, or the GPU from the helper', () => {
    for (const token of [
      'getState',
      'setState',
      'commitDocumentChange',
      'useEditorStore',
      'executeCommand',
      'setDocumentFromCommand',
      'duplicateLayer(',
      'uploadMask(',
      'createMask(',
    ] as const) {
      expect(source, `pure helper must not call ${token}`).not.toContain(token);
    }
  });

  it('keeps exactly one mutation marker, so the §11 arm-C substitution is unambiguous', () => {
    expect(source.match(/CR7_MUTATION_GUARD_TRANSIENT_LAYER_ID/gu)).toHaveLength(1);
    expect(source).toMatch(
      /\/\/ CR7_MUTATION_GUARD_TRANSIENT_LAYER_ID\n\s*if \(!transientLayerIdIsUncommitted\(/u,
    );
  });
});
