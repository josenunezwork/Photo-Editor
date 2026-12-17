import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { askButtonEnergy } from '@/lib/shell/askEnergyChrome';
import { askButtonEnergy as askButtonEnergyFromAsk } from '@/ui/automation/agentRun/creative/partner/askEnergy';

/**
 * The top-bar Ask button ships in the install-precached shell. A static import of any Ask module from it pulls
 * a lazy Ask chunk into the precached graph, which the bundle guard rejects (that chunk is never warmed at install).
 */
describe('LocalAgentRunShortcut imports', () => {
  // The rail's Ask seat is boot chrome too: it draws the same spark and reads the same shell copy.
  it.each(['LocalAgentRunShortcut.tsx', 'AskPanelRail.tsx'])('%s reaches nothing under ui/automation statically', file => {
    const source = readFileSync(new URL(`./${file}`, import.meta.url), 'utf8');
    const specifiers = [...source.matchAll(/^import[^'"]*['"]([^'"]+)['"]/gm)].map(match => match[1]);
    expect(specifiers.length).toBeGreaterThan(0);
    expect(specifiers.filter(specifier => specifier!.includes('/ui/automation/'))).toEqual([]);
  });

  it('uses the same button rule Ask re-exports', () => {
    expect(askButtonEnergyFromAsk).toBe(askButtonEnergy);
  });
});
