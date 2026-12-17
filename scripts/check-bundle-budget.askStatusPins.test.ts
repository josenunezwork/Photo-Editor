import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { manualChunkForPinnedSource } from '../vite.config';

// Ask's status words are read at module scope by Activity (agent-run) and Series review (agent-project). Left in
// agent-run, the agent-run <-> agent-project chunk cycle read them before initialization: check-chunk-evaluation
// failed 38 times on main d33c4f2a6a.. ("Cannot access 'u' before initialization"). The leaf sits in
// agent-run-contracts, which both chunks load first and which imports neither.
const LEAF = 'src/ui/automation/agentRun/creative/partner/activity/askStatusCopy.ts';

describe('Ask status words chunk pin', () => {
  it('puts the status-word leaf in agent-run-contracts', () => {
    expect(manualChunkForPinnedSource(`/repo/${LEAF}`)).toBe('agent-run-contracts');
  });

  it('keeps the leaf import-free so the contracts chunk cannot gain an agent-run edge through it', () => {
    const source = readFileSync(resolve(import.meta.dirname, '..', LEAF), 'utf8');
    expect(source).toContain('export const ASK_STATUS_COPY');
    expect(source.match(/^\s*import\s/gm) ?? []).toEqual([]);
  });
});
