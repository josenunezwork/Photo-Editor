import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { deterministicWorkerRefusal } from '@/lib/automation/generalImage/layerProgramRunner';
import { GENERAL_IMAGE_DONOR_PHASE_REFUSAL } from '@/lib/automation/generalImage/layerSourceProtocol';
import {
  DETERMINISTIC_WORKER_REFUSALS, DONOR_PHASE_UNVERIFIED, WORKER_REFUSAL_ENTRIES, workerRefusalBehaviour,
} from './workerRefusalReasons';

const MARK_REMOVAL_PY = 'scripts/generalImageWorker/measuredMarkRemoval.py';
const EXECUTOR_TS = 'scripts/generalImageWorker/layerSourceExecutor.ts';
const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

/**
 * Every other finish("...") literal in measuredMarkRemoval.py edit(). These are success summaries (removalMethod is set
 * before they return), so they are not refusals and stay out of the table. A new literal here forces a decision: add it
 * to the table with a behaviour, or to this list.
 */
const MARK_REMOVAL_NON_TABLE_FINISH = [
  'Filled the mark from a uniform surrounding sample.',
  'Matched the surrounding shading and grain.',
  'Reconstructed repeating vent or louver pattern via verified periodic donor.',
  'Reconstructed texture covered by an opaque mark.',
  'Recovered detail from the fitted translucent overlay.',
  'Synthesised texture for the area covered by an opaque mark from nearby intact texture.',
];

/** refused('lama', '...') literals in executeTiledLama that are transient on purpose (malformed input or tile output). */
const LAMA_TRANSIENT_REFUSALS = [
  'Could not encode the reconstructed region.',
  'Invalid LaMa source or inpaint mask.',
  'Invalid LaMa tile.',
  'LaMa returned a tile with the wrong dimensions.',
];

function quotedLiterals(text: string, call: RegExp, quote: '"' | "'"): string[] {
  const literal = quote === '"' ? /"((?:[^"\\]|\\.)*)"/g : /'((?:[^'\\]|\\.)*)'/g;
  return [...text.matchAll(call)].flatMap(match => [...match[1]!.matchAll(literal)].map(found => found[1]!));
}

describe('worker refusal table contract', () => {
  it.each(WORKER_REFUSAL_ENTRIES.map(entry => [entry.sourceKind, entry.reason, entry.site] as const))(
    '%s "%s" is present verbatim in %s', (_kind, reason, site) => {
      const quote = site.endsWith('.py') ? '"' : "'";
      expect(read(site)).toContain(`${quote}${reason}${quote}`);
    });

  it('keys each reason once per source kind', () => {
    const keys = WORKER_REFUSAL_ENTRIES.map(entry => `${entry.sourceKind}\n${entry.reason}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(Object.values(DETERMINISTIC_WORKER_REFUSALS).reduce((sum, row) => sum + Object.keys(row).length, 0)).toBe(keys.length);
  });

  it('pins the donor phase refusal to the shared constant the executor sends', () => {
    expect(DONOR_PHASE_UNVERIFIED).toBe(GENERAL_IMAGE_DONOR_PHASE_REFUSAL);
    expect(read(EXECUTOR_TS)).toContain('return refused(request.kind, GENERAL_IMAGE_DONOR_PHASE_REFUSAL);');
  });

  it('pins the path that turns a measured removal summary into the op:remove-mark refusal reason', () => {
    expect(read(EXECUTOR_TS)).toMatch(/measurements\.removalMethod === 0\) \{\s*return refused\(request\.kind, summary\);/);
  });

  it('classifies every finish("...") literal in measuredMarkRemoval.py', () => {
    const literals = new Set(quotedLiterals(read(MARK_REMOVAL_PY), /\bfinish\(([^\n]*)\)\s*$/gm, '"'));
    const tabled = WORKER_REFUSAL_ENTRIES.filter(entry => entry.site === MARK_REMOVAL_PY).map(entry => entry.reason);
    for (const reason of tabled) expect(literals).toContain(reason);
    expect([...literals].filter(literal => !tabled.includes(literal)).sort()).toEqual(MARK_REMOVAL_NON_TABLE_FINISH);
  });

  it("classifies every refused('lama', '...') literal in layerSourceExecutor.ts", () => {
    const literals = new Set(quotedLiterals(read(EXECUTOR_TS), /refused\('lama', ('(?:[^'\\]|\\.)*')\)/g, "'"));
    const tabled = WORKER_REFUSAL_ENTRIES.filter(entry => entry.sourceKind === 'inpaint:lama').map(entry => entry.reason);
    expect([...literals].filter(literal => !tabled.includes(literal)).sort()).toEqual(LAMA_TRANSIENT_REFUSALS);
  });

  it('answers through the runner export unchanged', () => {
    for (const entry of WORKER_REFUSAL_ENTRIES) {
      expect(deterministicWorkerRefusal(entry.sourceKind, entry.reason)).toBe(entry.behaviour);
      expect(workerRefusalBehaviour(entry.sourceKind, entry.reason)).toBe(entry.behaviour);
    }
    expect(deterministicWorkerRefusal('inpaint:lama', 'LaMa tile 1 refused (sandbox:timeout).')).toBeNull();
    expect(deterministicWorkerRefusal('op:remove-mark', 'LaMa did not change the target pixels.')).toBeNull();
    expect(deterministicWorkerRefusal('toString', 'constructor')).toBeNull();
  });
});
