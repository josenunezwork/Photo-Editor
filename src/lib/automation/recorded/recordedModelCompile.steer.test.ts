// rec-webmodel item 2: "Ask a model to understand these" sends only the not-understood phrases and the rule
// vocabulary (no steps, no picture), under its own click-minted grant, and returns chips that change nothing.
import { expect, it, vi } from 'vitest';

import type { DesktopCliSourceV1 } from '@/lib/automation/provider/desktopCliProviderTurn';
import type { PlatformAiSection } from '@/lib/platform/host/platformHost';
import { syntheticRecordedAutomation } from './recordedCompileTestRecording';
import { RECORDED_STEER_TEMPLATES } from './recordedSteer';
import {
  askModelToUnderstandSteerV1,
  mintRecordedCompileGrantV1,
  mintRecordedSteerGrantV1,
  parseRecordedSteerMappingV1,
  recordedSteerAskPromptV1,
} from './recordedModelCompile';

const RUN = 'steer-run-1';
const DOC = 'document-1';
const SOURCE: DesktopCliSourceV1 = { id: 'claude', kind: 'cli', label: 'CLI', billing: 'own-account', availability: 'offered' };
const PHRASES = ['square 1500 with a small border', 'lol whatever'];

function fakeAi(replies: string[]) {
  const prompts: { prompt: string; images?: unknown }[] = [];
  const run = vi.fn(async (request: { prompt: string; images?: unknown }) => {
    prompts.push(request);
    return { ok: true as const, value: { text: replies.shift() ?? '' } };
  });
  return { ai: { list: vi.fn(), run, cancel: vi.fn(async () => ({ ok: true })) } as unknown as PlatformAiSection, run, prompts };
}

function mintSteer(active = true): object | null {
  vi.stubGlobal('navigator', { userActivation: { isActive: active } });
  try { return mintRecordedSteerGrantV1({ runId: RUN, documentId: DOC, source: SOURCE }); } finally { vi.unstubAllGlobals(); }
}

it('the prompt carries the phrases and every rule name, and nothing from the steps', () => {
  const automation = syntheticRecordedAutomation();
  const prompt = recordedSteerAskPromptV1(PHRASES);
  for (const phrase of PHRASES) expect(prompt).toContain(phrase);
  for (const template of RECORDED_STEER_TEMPLATES) expect(prompt).toContain(template);
  for (const step of automation.steps) expect(prompt).not.toContain(step.say);
});

it('parses a mapping into chips and drops entries that do not fit', () => {
  const automation = syntheticRecordedAutomation();
  const chips = parseRecordedSteerMappingV1({ mappings: [
    { phraseIndex: 0, template: 'frame', values: { width: 1500, height: 1500, margin: 0.05 } },
    { phraseIndex: 1, template: 'no-such-rule', values: {} },
  ] }, PHRASES, automation);
  expect(chips).not.toBeNull();
  expect(chips!.map((chip) => [chip.phrase, chip.template])).toEqual([[PHRASES[0], 'frame']]);
  expect(chips![0]!.constraints[0]).toMatchObject({ kind: 'frame', width: 1500, height: 1500 });
  expect(parseRecordedSteerMappingV1({ mappings: [], extra: 1 }, PHRASES, automation)).toBeNull();
  expect(parseRecordedSteerMappingV1({ mappings: [{ phraseIndex: 0, template: 'frame', values: { width: 99999, height: 1, margin: 0 } }] }, PHRASES, automation)).toEqual([]);
});

it('sends once, text only, after a click-minted steer grant, and returns chips', async () => {
  const automation = syntheticRecordedAutomation();
  const { ai, run, prompts } = fakeAi([JSON.stringify({ mappings: [{ phraseIndex: 0, template: 'frame', values: { width: 1500, height: 1500, margin: 0.05 } }] })]);
  const result = await askModelToUnderstandSteerV1({ automation, phrases: PHRASES, grant: mintSteer(), source: SOURCE, ai, runId: RUN, documentId: DOC });
  expect(result.status).toBe('answered');
  expect(result.turns).toBe(1);
  expect(run).toHaveBeenCalledTimes(1);
  expect(prompts[0]!.images).toBeUndefined();
  expect(prompts[0]!.prompt).toBe(recordedSteerAskPromptV1(PHRASES));
  if (result.status === 'answered') expect(result.chips).toHaveLength(1);
});

it('refuses without a live click, with a compile grant, or with nothing to ask; nothing is sent', async () => {
  const automation = syntheticRecordedAutomation();
  const { ai, run } = fakeAi(['{}']);
  const base = { automation, phrases: PHRASES, source: SOURCE, ai, runId: RUN, documentId: DOC };
  expect((await askModelToUnderstandSteerV1({ ...base, grant: mintSteer(false) })).status).toBe('refused');
  vi.stubGlobal('navigator', { userActivation: { isActive: true } });
  const compileGrant = mintRecordedCompileGrantV1({ runId: RUN, documentId: DOC, source: SOURCE, imageBytesDigest: null });
  vi.unstubAllGlobals();
  expect((await askModelToUnderstandSteerV1({ ...base, grant: compileGrant })).status).toBe('refused');
  expect((await askModelToUnderstandSteerV1({ ...base, phrases: [], grant: mintSteer() })).status).toBe('refused');
  expect((await askModelToUnderstandSteerV1({ ...base, ai: null, grant: mintSteer() })).status).toBe('refused');
  expect(run).not.toHaveBeenCalled();
});

it('one repair turn, then gives up; a grant is spent once', async () => {
  const automation = syntheticRecordedAutomation();
  const { ai, run } = fakeAi(['not json', 'still not']);
  const grant = mintSteer();
  const result = await askModelToUnderstandSteerV1({ automation, phrases: PHRASES, grant, source: SOURCE, ai, runId: RUN, documentId: DOC });
  expect(result).toMatchObject({ status: 'gave-up', turns: 2, reason: 'invalid-response' });
  expect(run).toHaveBeenCalledTimes(2);
  expect((await askModelToUnderstandSteerV1({ automation, phrases: PHRASES, grant, source: SOURCE, ai, runId: RUN, documentId: DOC })).status).toBe('refused');
});
