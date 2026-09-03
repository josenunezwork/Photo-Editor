import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

/**
 * `transientDocumentPreview.ts` is eager: `CanvasView` imports it directly. It
 * is therefore the one module in this lane that must stay agent-agnostic and
 * store-free, or the Canvas seam becomes an Agent import and an execution edge.
 */
const source = readFileSync(new URL('./transientDocumentPreview.ts', import.meta.url), 'utf8');

const importSpecifiers = [
  ...source.matchAll(/\bfrom\s+['"]([^'"]+)['"]/gu),
  ...source.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/gu),
].map((match) => match[1]!);

describe('transientDocumentPreview neutrality', () => {
  it('imports only the model type and the shared transient-revision predicate', () => {
    expect([...importSpecifiers].sort()).toEqual([
      '@/lib/layer/layerBlendPreview',
      '@/model/Document',
    ]);
  });

  it('reaches no store, executor, execution gate, receipt, or witness module', () => {
    const bannedSpecifierFragments = [
      '@/state/',
      'editorStore',
      'executionGate',
      'agentExactStoreCommand',
      'Execution',
      'proposalPreviewCoordinator',
      'withRevertedDocumentState',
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

  it('carries no agent, automation, or provider vocabulary', () => {
    const bannedTokens = ['agent', 'Agent', 'automation', 'Automation', 'provider', 'proposal', 'Proposal'] as const;

    for (const token of bannedTokens) {
      expect(source, `neutral seam must not mention ${token}`).not.toContain(token);
    }
  });

  it('never writes the store or history from the helper', () => {
    for (const token of ['getState', 'setState', 'commitDocumentChange', 'useEditorStore'] as const) {
      expect(source, `pure helper must not call ${token}`).not.toContain(token);
    }
  });
});
