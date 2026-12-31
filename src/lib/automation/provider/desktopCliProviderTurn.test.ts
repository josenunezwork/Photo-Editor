import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

import type {
  CreativeCandidateTemplateIdV1,
  CreativeCritiqueRequestV1,
  CreativePlanningRequestV1,
} from '@/lib/automation/agent/creative/creativeSessionTypes';
import { parseCreativeCandidateProposalV1 } from '@/lib/automation/agent/creative/creativeCandidateProposal';
import type { PlatformAiSection } from '@/lib/platform/host/platformHost';
import { webPlatformHost } from '@/lib/platform/host/platformHost';
import {
  consumeDesktopCliProviderGrantV1,
  createDesktopCliProviderPortV1,
  DESKTOP_CLI_PROVIDER_GRANT_V1,
  DESKTOP_CLI_TEMPLATE_FIELDS_V1,
  desktopCliPromptV1,
  desktopCliProviderGrantRemainingV1,
  desktopCliProviderSourcesV1,
  desktopCliReplyObjectV1,
  mintDesktopCliProviderGrantV1,
  revokeDesktopCliProviderGrantV1,
  runDesktopCliProviderTurnV1,
  type DesktopCliSourceV1,
} from './desktopCliProviderTurn';

// Every `host.ai` here is a fake: no shell, no CLI and no paid call.
const SOURCE_STAMP = Object.freeze({ documentId: 'doc-1', revision: 2, generation: 3, resourceGeneration: 4, snapshotId: 'snap-1' });
const RUN = 'run-1';
const DOC = 'doc-1';
const CODEX: DesktopCliSourceV1 = { id: 'codex', kind: 'cli', label: 'Codex', billing: 'own-account', availability: 'needs-check' };
const LOCAL: DesktopCliSourceV1 = { id: 'ollama:llava:7b', kind: 'local', label: 'llava', billing: 'free', availability: 'offered' };
const PNG_URL = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]).toString('base64')}`;

const planning: CreativePlanningRequestV1 = {
  version: 'creative-planning-request-v1', requestId: 'request-1', mode: 'initial', sessionId: 'session-1', source: SOURCE_STAMP,
  referenceCandidateId: null, parentCandidateId: null, regionAcceptanceId: null,
  intentRevision: 1, sequence: 1, admissionDigest: 'a'.repeat(64), goal: 'Make the light gently warmer.',
  allowedTemplates: ['temperature-v1', 'exposure-v1'], maxCandidates: 2, scope: 'whole-photo',
  images: [{ partId: 'current-frame', role: 'current', candidateId: null, digest: 'd'.repeat(64), width: 2, height: 1 }],
};
const critique: CreativeCritiqueRequestV1 = {
  version: 'creative-critique-request-v1', requestId: 'review-1', sessionId: 'session-1', source: SOURCE_STAMP,
  referenceCandidateId: 'reference-1', candidateId: 'selected-1', intentRevision: 2, sequence: 2, admissionDigest: 'b'.repeat(64),
  clauses: [{ clauseId: 'clause-1', text: 'Keep the food believable' }],
  images: [
    { partId: 'before-frame', role: 'reference', candidateId: 'reference-1', digest: 'd'.repeat(64), width: 2, height: 1 },
    { partId: 'after-frame', role: 'candidate', candidateId: 'selected-1', digest: 'd'.repeat(64), width: 2, height: 1 },
  ],
};
const PROPOSAL = { version: 'creative-candidates-v1', requestId: 'request-1', candidates: [{ templateId: 'temperature-v1', temperaturePermille: 300 }] };

function fakeAi(text = '```json\n' + JSON.stringify(PROPOSAL) + '\n```', code: 'timeout' | 'failed' | null = null) {
  const run = vi.fn<PlatformAiSection['run']>(async () => (code ? { ok: false, code } : { ok: true, value: { text } }));
  const cancel = vi.fn<PlatformAiSection['cancel']>(async () => ({ ok: true, value: null }));
  const list = vi.fn<PlatformAiSection['list']>(async () => ({ ok: true, value: { clis: [{ id: 'codex', version: '0.153.4' }], local: [{ id: 'ollama:llava:7b', label: 'llava (Ollama, on this Mac)' }] } }));
  return { ai: { list, run, cancel } satisfies PlatformAiSection, run, cancel, list };
}

/** Mints during a stubbed live click, as the arming card's handler would. */
function mintWith(isActive: boolean, descriptor: unknown) {
  vi.stubGlobal('navigator', { userActivation: { isActive } });
  try {
    return mintDesktopCliProviderGrantV1({ descriptor });
  } finally {
    vi.unstubAllGlobals();
  }
}

function arm(source: DesktopCliSourceV1 = CODEX, maxTurns = 2, overrides: Record<string, unknown> = {}) {
  return mintWith(true, { version: DESKTOP_CLI_PROVIDER_GRANT_V1, runId: RUN, documentId: DOC, sourceId: source.id, billing: source.billing, maxTurns, ...overrides });
}

const turn = (ai: PlatformAiSection | null, grant: object | null, extra: Record<string, unknown> = {}) => runDesktopCliProviderTurnV1({
  ai, grant, runId: RUN, documentId: DOC, source: CODEX, captures: [PNG_URL], request: planning, signal: new AbortController().signal, ...extra,
});
const failure = (promise: Promise<unknown>) => promise.then(() => 'ok', (error: { code?: string }) => error.code ?? 'thrown');

describe('desktop CLI provider turn', () => {
  it('runs one turn through host.ai.run: prompt and images as data, reply parsed as the browser path parses it', async () => {
    const { ai, run } = fakeAi();
    const grant = arm();
    await expect(turn(ai, grant)).resolves.toEqual(PROPOSAL);
    expect(run).toHaveBeenCalledTimes(1);
    const request = run.mock.calls[0]![0];
    expect(request.id).toBe('codex');
    expect(request.runId).toMatch(/^[0-9a-f]{32}$/u);
    expect(request.prompt).toContain('Make the light gently warmer.');
    expect(request.prompt).not.toContain('doc-1');
    expect(request.prompt).not.toContain('session-1');
    expect(request.images).toHaveLength(1);
    expect(Array.from(request.images![0]!.subarray(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(desktopCliProviderGrantRemainingV1(grant)).toBe(1);
  });

  it('consent required: no grant, a revoked grant or a grant for another source never reaches ai.run', async () => {
    const { ai, run } = fakeAi();
    expect(await failure(turn(ai, null))).toBe('consent-required');
    const revoked = arm();
    revokeDesktopCliProviderGrantV1(revoked);
    expect(await failure(turn(ai, revoked))).toBe('consent-required');
    expect(await failure(turn(ai, arm(LOCAL)))).toBe('consent-required');
    expect(await failure(turn(ai, arm(CODEX, 2, { runId: 'other-run' })))).toBe('consent-required');
    expect(run).not.toHaveBeenCalled();
  });

  it('a grant armed for a free local model never admits a paid CLI under the same id', async () => {
    const { ai, run } = fakeAi();
    const freeGrant = arm({ ...CODEX, billing: 'free' });
    expect(await failure(turn(ai, freeGrant))).toBe('consent-required');
    expect(desktopCliProviderGrantRemainingV1(freeGrant)).toBe(0);
    expect(run).not.toHaveBeenCalled();
  });

  it('the ceiling holds: each turn spends a whole unit before dispatch, a failed call gives nothing back', async () => {
    const { ai, run } = fakeAi('', 'failed');
    const grant = arm(CODEX, 2);
    expect(await failure(turn(ai, grant))).toBe('provider-request-failed');
    expect(await failure(turn(ai, grant))).toBe('provider-request-failed');
    expect(await failure(turn(ai, grant))).toBe('consent-required');
    expect(run).toHaveBeenCalledTimes(2);
    expect(consumeDesktopCliProviderGrantV1(grant, { runId: RUN, documentId: DOC, source: CODEX })).toEqual({ ok: false, reason: 'grant-exhausted' });
  });

  it('a malformed request spends nothing and sends nothing', async () => {
    const { ai, run } = fakeAi();
    const grant = arm(CODEX, 1);
    expect(await failure(turn(ai, grant, { request: { ...planning, extra: 1 } }))).toBe('invalid-request');
    expect(await failure(turn(ai, grant, { captures: [] }))).toBe('invalid-request');
    expect(await failure(turn(ai, grant, { captures: ['data:text/html;base64,PGI+'] }))).toBe('invalid-request');
    expect(run).not.toHaveBeenCalled();
    expect(desktopCliProviderGrantRemainingV1(grant)).toBe(1);
  });

  it('the web has no source and no turn', async () => {
    expect(webPlatformHost.ai).toBeNull();
    await expect(desktopCliProviderSourcesV1(webPlatformHost.ai)).resolves.toEqual([]);
    expect(await failure(turn(null, arm()))).toBe('provider-unavailable');
  });

  it('lists CLIs as own-account and local models as free sources', async () => {
    const { ai } = fakeAi();
    const sources = await desktopCliProviderSourcesV1(ai);
    expect(sources.map(source => [source.id, source.kind, source.billing])).toEqual([['codex', 'cli', 'own-account'], ['ollama:llava:7b', 'local', 'free']]);
    // Fix round 4: codex's own-home tools check needs the person's sign-in, so it runs only inside a consented run;
    // listing shows codex as needing that check, never as offered outright.
    expect(sources.find(source => source.id === 'codex')?.availability).toBe('needs-check');
    expect(sources.find(source => source.id === 'codex')?.label).toMatch(/checked when you run it/u);
    expect(sources.find(source => source.id === 'ollama:llava:7b')?.availability).toBe('offered');
    const failing = { ...ai, list: async () => ({ ok: false as const, code: 'failed' as const }) };
    await expect(desktopCliProviderSourcesV1(failing)).resolves.toEqual([]);
  });

  it('maps timeout and cancel, and cancel names the run', async () => {
    expect(await failure(turn(fakeAi('', 'timeout').ai, arm()))).toBe('timeout');
    const controller = new AbortController();
    const { ai, cancel } = fakeAi();
    ai.run = vi.fn(async () => { controller.abort(); return { ok: false as const, code: 'cancelled' as const }; });
    expect(await failure(turn(ai, arm(), { signal: controller.signal }))).toBe('cancelled');
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(cancel.mock.calls[0]![0].runId).toBe((ai.run as ReturnType<typeof vi.fn>).mock.calls[0]![0].runId);
  });

  it('refuses a reply that is not the requested shape', async () => {
    expect(await failure(turn(fakeAi('sure! here is a warmer look').ai, arm()))).toBe('invalid-response');
    expect(await failure(turn(fakeAi(JSON.stringify({ ...PROPOSAL, requestId: 'other' })).ai, arm()))).toBe('invalid-response');
    expect(desktopCliReplyObjectV1('noise {"a":1} tail')).toEqual({ a: 1 });
  });

  it('runs a critique through the port, one capture per image', async () => {
    const reply = { version: 'creative-critique-v1', requestId: 'review-1', judgments: [{ clauseId: 'clause-1', verdict: 'tradeoff', observation: 'Warmer, still believable.' }] };
    const { ai, run } = fakeAi(JSON.stringify(reply));
    const port = createDesktopCliProviderPortV1({ ai, grant: arm(), runId: RUN, documentId: DOC, source: CODEX, capture: async request => request.images.map(() => PNG_URL) });
    await expect(port.requestCritique(critique, new AbortController().signal)).resolves.toEqual(reply);
    expect(run.mock.calls[0]![0].images).toHaveLength(2);
  });

  it('a grant is minted only during a live user activation (Kept rule 3)', () => {
    const descriptor = { version: DESKTOP_CLI_PROVIDER_GRANT_V1, runId: RUN, documentId: DOC, sourceId: 'codex', billing: 'own-account', maxTurns: 1 };
    expect(mintDesktopCliProviderGrantV1({ descriptor })).toBeNull();
    expect(mintWith(false, descriptor)).toBeNull();
    expect(mintWith(true, { ...descriptor, maxTurns: 33 })).toBeNull();
    expect(mintWith(true, { ...descriptor, sourceId: '--flag' })).toBeNull();
    expect(mintWith(true, descriptor)).not.toBeNull();
  });

  it('Kept rule 3: only the Ask turn and the recording compile call host.ai.run or name the ai.run channel', () => {
    const hits = execFileSync('git', ['grep', '--untracked', '-l', '-E', String.raw`ai\??\.run\(|'ai\.run'|"ai\.run"`, '--', 'src'], { encoding: 'utf8' })
      .split('\n').filter(line => line.length > 0 && !/\.test\.tsx?$/u.test(line));
    expect(hits.sort()).toEqual([
      'src/lib/automation/provider/desktopCliProviderTurn.ts',
      'src/lib/automation/recorded/recordedModelCompile.ts',
      'src/lib/platform/host/desktopBridgeContract.ts',
      'src/lib/platform/host/desktopPlatformHost.ts',
      'src/lib/platform/host/platformHost.ts',
    ]);
    const importers = execFileSync('git', ['grep', '--untracked', '-l', 'desktopCliProviderTurn', '--', 'src'], { encoding: 'utf8' })
      .split('\n').filter(line => line.length > 0 && !/\.test\.tsx?$/u.test(line));
    // The recording compile (ADR 0275) and the writer of a program for a wish (docs/adr/2198-a-model-the-person-has-connected-may-write-a-program-for-a.md) are the other
    // callers of this turn's grant. One more importer is a new recipient path and needs its own consent decision.
    // `askByKey` takes the source's type alone: it asks with the person's own key, which docs/adr/2252-draft-ask-goes-by-the-person-s-claude-plan-or-by-their-own.md decided.
    expect(importers.sort()).toEqual(['src/lib/automation/askWay/askByKey.ts', 'src/lib/automation/program/writeProgram.ts', 'src/lib/automation/recorded/recordedModelCompile.ts']);
    expect(readFileSync('src/lib/automation/askWay/askByKey.ts', 'utf8')).toMatch(/^import type \{ DesktopCliSourceV1 \} from '@\/lib\/automation\/provider\/desktopCliProviderTurn';$/mu);
    for (const importer of importers) expect(importer).not.toMatch(/mcp|tool/iu);
  });

  it('Kept rule 3: only askByKey asks with the person\'s own key', () => {
    const askers = execFileSync('git', ['grep', '--untracked', '-l', '-E', String.raw`(askWay|shell)\??\.ask\(|'askWay\.ask'`, '--', 'src'], { encoding: 'utf8' })
      .split('\n').filter(line => line.length > 0 && !/\.test\.tsx?$/u.test(line));
    expect(askers.sort()).toEqual([
      'src/lib/automation/askWay/askByKey.ts',
      'src/lib/platform/host/desktopBridgeContract.ts',
      'src/lib/platform/host/desktopPlatformHost.ts',
      'src/lib/platform/host/platformHost.ts',
    ]);
  });

  it('the prompt spells every template field the proposal parser accepts', () => {
    for (const template of Object.keys(DESKTOP_CLI_TEMPLATE_FIELDS_V1) as CreativeCandidateTemplateIdV1[]) {
      const scope = template === 'light-balance-v1' ? 'both-regions' : 'whole-photo';
      const request = { ...planning, allowedTemplates: [template], scope, regionAcceptanceId: scope === 'whole-photo' ? null : 'region-1', mode: scope === 'whole-photo' ? 'initial' : 'correction', referenceCandidateId: scope === 'whole-photo' ? null : 'ref-1', parentCandidateId: scope === 'whole-photo' ? null : 'parent-1', images: [planning.images[0]!] } as CreativePlanningRequestV1;
      const candidate = Object.fromEntries([['templateId', template], ...Object.keys(DESKTOP_CLI_TEMPLATE_FIELDS_V1[template]).map(field => [field, 0])]);
      expect(parseCreativeCandidateProposalV1({ version: 'creative-candidates-v1', requestId: 'request-1', candidates: [candidate] }, request)).not.toBeNull();
      expect(desktopCliPromptV1(request)).toContain(`"templateId":"${template}"`);
    }
  });
});

describe('fix round 1: consent needs a live click', () => {
  it('a caller cannot mint a grant by passing its own activation object', () => {
    vi.stubGlobal('navigator', { userActivation: { isActive: false } });
    try {
      const descriptor = { version: DESKTOP_CLI_PROVIDER_GRANT_V1, runId: RUN, documentId: DOC, sourceId: 'codex', billing: 'own-account', maxTurns: 1 };
      const forged = { descriptor, userActivation: { isActive: true } } as Parameters<typeof mintDesktopCliProviderGrantV1>[0];
      expect(mintDesktopCliProviderGrantV1(forged)).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

// desk-ipcneedscheck: the shell says which CLIs need the at-run tools check; the renderer reads it, and keeps its own
// rule (codex) only for an older shell whose reply has no status.
describe('availability comes from the ai.list status', () => {
  const listing = (clis: { id: 'codex' | 'claude' | 'agy'; version: string; status?: 'offered' | 'needs-check' }[]) => {
    const { ai } = fakeAi();
    return { ...ai, list: vi.fn<PlatformAiSection['list']>(async () => ({ ok: true, value: { clis, local: [] } })) };
  };
  const availability = async (ai: PlatformAiSection) => (await desktopCliProviderSourcesV1(ai)).map(source => [source.id, source.availability, /checked when you run it/u.test(source.label)]);

  it('follows the reply, not a hard-coded id', async () => {
    expect(await availability(listing([{ id: 'codex', version: '1', status: 'offered' }, { id: 'claude', version: '2', status: 'needs-check' }])))
      .toEqual([['codex', 'offered', false], ['claude', 'needs-check', true]]);
  });

  it('an older reply without status keeps today\'s rule: codex needs a check, the rest are offered', async () => {
    expect(await availability(listing([{ id: 'codex', version: '1' }, { id: 'claude', version: '2' }])))
      .toEqual([['codex', 'needs-check', true], ['claude', 'offered', false]]);
  });
});
