// @vitest-environment jsdom
// rec-askpacket (audit findings 4, 5 and 6): what an Ask card sends is exactly what it shows. A step edit while the
// picture is ticked never sends the old picture; a packet whose steps changed (or a stored answer that no longer
// fits) is refused before any reuse or send; the "what is sent" line names the picture when one goes; and
// "Show the exact text" is byte for byte the prompt the model receives. Every model here is a fake; nothing is sent.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { sha256Bytes } from '@/lib/automation/core/digest';
import type { RecordedAnnotatedImageV1 } from '@/lib/automation/recorded/recordedAnnotatedImage';
import { sampleRecordedAutomationJson } from '@/lib/automation/recorded/recordedAutomationFixtures';
import { RECORDED_AUTOMATION_LIMITS, type RecordedAutomationV1, type RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import { parseStoredRecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationValidation';
import { packRecordedCompileRequestV1 } from '@/lib/automation/recorded/recordedContextPacket';
import {
  compileUndecidedStepsWithModelV1,
  mintRecordedCompileGrantV1,
  type RecordedAskAiV1,
  type RecordedModelCompileResultV1,
} from '@/lib/automation/recorded/recordedModelCompile';
import { RECORDED_PICTURE_COPY } from '@/ui/panels/recorded-lazy/recordedPictureCopy';
import { RECORDED_ASK_SEND_COPY } from '@/ui/panels/recorded-lazy/recordedSheetModel';

const CLAUDE = { id: 'claude', kind: 'cli', label: 'Claude Code', billing: 'own-account', availability: 'offered' } as const;

interface SentRun { prompt: string; images: readonly Uint8Array[] }
const state = {
  ai: null as RecordedAskAiV1 | null,
  /** Each picture draw: resolves at once unless `holdDraws` is set, then waits for the test. */
  holdDraws: false,
  draws: [] as Array<{ steps: number; resolve: () => void }>,
  /** When set, the compile is a fake whose result the test settles; otherwise the real compile runs. */
  fakeCompile: null as null | { resolve?: (result: RecordedModelCompileResultV1) => void },
};

vi.mock('@/ui/panels/recorded-lazy/useRecordedAskSources', () => ({
  useRecordedAskSourcesV1: () => ({ sources: [CLAUDE], ai: state.ai }),
}));
vi.mock('@/lib/automation/recorded/recordedAnnotatedImage', async (original) => ({
  ...(await original<object>()),
  renderRecordedAnnotatedImageV1: async (_raster: unknown, steps: readonly RecordedStepV1[]): Promise<RecordedAnnotatedImageV1> => {
    // A distinct JPEG per step count, with its real byte digest, so the compile's own picture checks run for real.
    const jpeg = new Uint8Array([0xff, 0xd8, 0x10, steps.length, 0xff, 0xd9]);
    const image = {
      jpeg, pixelDigest: 'pix-' + steps.length, bytesDigest: await sha256Bytes(jpeg), width: 4, height: 4, quality: 70,
      crop: { x0: 0, y0: 0, x1: 1, y1: 1 }, legend: [], legendText: 'LEGEND FOR ' + steps.length + ' STEPS',
    } as unknown as RecordedAnnotatedImageV1;
    if (!state.holdDraws) return image;
    return new Promise((resolve) => { state.draws.push({ steps: steps.length, resolve: () => resolve(image) }); });
  },
}));
vi.mock('@/lib/automation/recorded/recordedModelCompile', async (original) => {
  const real = await original<typeof import('@/lib/automation/recorded/recordedModelCompile')>();
  return {
    ...real,
    compileUndecidedStepsWithModelV1: ((input: Parameters<typeof real.compileUndecidedStepsWithModelV1>[0]) => {
      const fake = state.fakeCompile;
      if (!fake) return real.compileUndecidedStepsWithModelV1(input);
      return new Promise<RecordedModelCompileResultV1>((resolve) => { fake.resolve = resolve; });
    }) as typeof real.compileUndecidedStepsWithModelV1,
  };
});

import { RecordedAskModelCard } from '@/ui/panels/recorded-lazy/RecordedAskModelCard';
import { RecordedSteerAskCard } from '@/ui/panels/recorded-lazy/RecordedSteerAskCard';

/** A model that records every prompt and picture it is handed and answers with nothing decided. */
function recordingAi(reply = '{"answers":[]}') {
  const sent: SentRun[] = [];
  const ai: RecordedAskAiV1 = {
    run: async (request) => {
      sent.push({ prompt: request.prompt, images: request.images ?? [] });
      return { ok: true, value: { text: reply } };
    },
    cancel: async () => ({ ok: true, value: null }),
  };
  return { ai, sent };
}

function automation(): RecordedAutomationV1 {
  const parsed = parseStoredRecordedAutomationV1(sampleRecordedAutomationJson());
  if (!parsed.ok) throw new Error('fixture invalid');
  return {
    ...parsed.automation,
    steps: parsed.automation.steps.map((step, index) => (index === 0 ? { ...step, status: 'needs-decision' as const } : step)),
  };
}

const RASTER = { width: 4, height: 4, data: new Uint8Array(64).fill(200) };
const shownText = (container: HTMLElement): string | null => container.querySelector('pre')?.textContent ?? null;

async function readySend(): Promise<HTMLButtonElement> {
  const send = await screen.findByRole('button', { name: RECORDED_ASK_SEND_COPY.send }) as HTMLButtonElement;
  await waitFor(() => expect(send.disabled).toBe(false));
  return send;
}

beforeAll(() => {
  globalThis.URL.createObjectURL = vi.fn(() => 'blob:picture');
  globalThis.URL.revokeObjectURL = vi.fn();
});
beforeEach(() => {
  // Grants are minted only inside a live click; the test's clicks stand in for the person's.
  Object.defineProperty(navigator, 'userActivation', { configurable: true, value: { isActive: true } });
});
afterEach(() => {
  cleanup();
  state.ai = null;
  state.holdDraws = false;
  state.draws.length = 0;
  state.fakeCompile = null;
});

describe('finding 4: a step edit while the picture is ticked never sends the old picture', () => {
  it('Send is off until the picture of the new steps is drawn, and then sends that picture and its legend', async () => {
    const { ai, sent } = recordingAi();
    state.ai = ai;
    const before = automation();
    const after = { ...before, steps: before.steps.slice(0, -1) };
    const { rerender, container } = render(<RecordedAskModelCard automation={before} contexts={new Map()} documentId="d1" onDecided={() => undefined} raster={RASTER} />);
    fireEvent.click(await screen.findByRole('checkbox', { name: RECORDED_PICTURE_COPY.tick }));
    await screen.findByRole('img', { name: RECORDED_PICTURE_COPY.thumbnail });
    const send = await readySend();

    state.holdDraws = true;
    rerender(<RecordedAskModelCard automation={after} contexts={new Map()} documentId="d1" onDecided={() => undefined} raster={RASTER} />);
    await waitFor(() => expect(state.draws).toHaveLength(1));
    // Give a stale pack every chance to finish.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
    expect(send.disabled).toBe(true);
    expect(screen.queryByRole('img', { name: RECORDED_PICTURE_COPY.thumbnail })).toBeNull();
    expect(container.textContent).not.toContain('LEGEND FOR ' + before.steps.length + ' STEPS');
    fireEvent.click(send);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
    expect(sent).toHaveLength(0);

    await act(async () => { state.draws[0]!.resolve(); });
    await readySend();
    const shown = shownText(container);
    fireEvent.click(send);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.prompt).toBe(shown);
    expect(sent[0]!.prompt).toContain('LEGEND FOR ' + after.steps.length + ' STEPS');
    expect(sent[0]!.prompt).not.toContain('LEGEND FOR ' + before.steps.length + ' STEPS');
    expect(Array.from(sent[0]!.images[0]!)).toEqual([0xff, 0xd8, 0x10, after.steps.length, 0xff, 0xd9]);
  });
});

describe('finding 5: a packet must still describe the steps before any reuse or send', () => {
  const source = CLAUDE;
  const grant = () => mintRecordedCompileGrantV1({ runId: 'r1', documentId: 'd1', source, imageBytesDigest: null });

  it('candidates reordered after packing: refused, nothing sent', async () => {
    const base = automation();
    expect(base.steps[0]!.candidates?.length ?? 0).toBeGreaterThanOrEqual(2);
    const packed = await packRecordedCompileRequestV1(base.steps, new Map());
    if (!packed.ok) throw new Error('pack failed');
    const reordered = { ...base, steps: base.steps.map((step, index) => (index === 0 ? { ...step, candidates: [...step.candidates!].reverse() } : step)) };
    const { ai, sent } = recordingAi(JSON.stringify({ answers: [{ stepId: 's1', choice: 0 }] }));
    const result = await compileUndecidedStepsWithModelV1({ automation: reordered, packet: packed.packet, grant: grant(), source, ai, runId: 'r1', documentId: 'd1', includeImage: false });
    expect(result).toEqual({ status: 'refused', turns: 0, reason: 'stale-packet' });
    expect(sent).toHaveLength(0);
  });

  it('a step re-decided after packing (same ids): refused', async () => {
    const base = automation();
    const packed = await packRecordedCompileRequestV1(base.steps, new Map());
    if (!packed.ok) throw new Error('pack failed');
    const decided = { ...base, steps: base.steps.map((step, index) => (index === 0 ? { ...step, status: 'decided' as const, binding: structuredClone(step.candidates![1]!) } : step)) };
    const { ai, sent } = recordingAi();
    const result = await compileUndecidedStepsWithModelV1({ automation: decided, packet: packed.packet, grant: grant(), source, ai, runId: 'r1', documentId: 'd1', includeImage: false });
    expect(result).toEqual({ status: 'refused', turns: 0, reason: 'stale-packet' });
    expect(sent).toHaveLength(0);
  });

  it('review 1: a step description, recorded values or place edited after packing: refused, nothing sent', async () => {
    const base = automation();
    const packed = await packRecordedCompileRequestV1(base.steps, new Map());
    if (!packed.ok) throw new Error('pack failed');
    const step0 = base.steps[0]!;
    const edits: Array<Record<string, unknown>> = [
      { say: step0.say + ' (edited)' },
      { literal: { ...(step0.literal as object), extra: 1 } },
      { from: { ...step0.from, historyIndex: step0.from.historyIndex + 7 } },
    ];
    for (const edit of edits) {
      const edited = { ...base, steps: base.steps.map((step, index) => (index === 0 ? { ...step, ...edit } as unknown as RecordedStepV1 : step)) };
      const { ai, sent } = recordingAi();
      const result = await compileUndecidedStepsWithModelV1({ automation: edited, packet: packed.packet, grant: grant(), source, ai, runId: 'r1', documentId: 'd1', includeImage: false });
      expect(result).toEqual({ status: 'refused', turns: 0, reason: 'stale-packet' });
      expect(sent).toHaveLength(0);
    }
  });

  it('a stored answer under the same cache key for other step ids: refused before the cache is read', async () => {
    const base = automation();
    const stepsA = base.steps.map((step, index) => (index === 0 ? { ...step, id: 'step-a' } : step));
    const packed = await packRecordedCompileRequestV1(stepsA, new Map());
    if (!packed.ok) throw new Error('pack failed');
    const stale = {
      ...base,
      steps: base.steps.map((step, index) => (index === 0 ? { ...step, id: 'step-b' } : step)),
      compiled: { roleProgram: null, documentSteps: [], cacheKey: packed.packet.cacheKey, answer: { answers: [{ stepId: 'step-a', choice: 0 }] } },
    } as RecordedAutomationV1;
    const result = await compileUndecidedStepsWithModelV1({ automation: stale, packet: packed.packet, grant: null, source, ai: null, runId: 'r1', documentId: 'd1', includeImage: false });
    expect(result).toEqual({ status: 'refused', turns: 0, reason: 'stale-packet' });
  });

  it('a stored answer that does not pass the reply parser is never returned as cached', async () => {
    const base = automation();
    const packed = await packRecordedCompileRequestV1(base.steps, new Map());
    if (!packed.ok) throw new Error('pack failed');
    const bad = { ...base, compiled: { roleProgram: null, documentSteps: [], cacheKey: packed.packet.cacheKey, answer: { answers: [{ stepId: base.steps[0]!.id, choice: 99 }] } } } as RecordedAutomationV1;
    const refused = await compileUndecidedStepsWithModelV1({ automation: bad, packet: packed.packet, grant: null, source, ai: null, runId: 'r1', documentId: 'd1', includeImage: false });
    expect(refused).toEqual({ status: 'refused', turns: 0, reason: 'provider-unavailable' });
    const good = { ...bad, compiled: { ...bad.compiled!, answer: { answers: [{ stepId: base.steps[0]!.id, choice: 1 }] } } } as RecordedAutomationV1;
    const cached = await compileUndecidedStepsWithModelV1({ automation: good, packet: packed.packet, grant: null, source, ai: null, runId: 'r1', documentId: 'd1', includeImage: false });
    expect(cached).toMatchObject({ status: 'cached', turns: 0, answer: { answers: [{ stepId: base.steps[0]!.id, choice: 1 }] } });
  });

  it('an answer that lands after Stop waiting is never applied', async () => {
    state.ai = recordingAi().ai;
    state.fakeCompile = {};
    const onDecided = vi.fn();
    render(<RecordedAskModelCard automation={automation()} contexts={new Map()} documentId="d1" onDecided={onDecided} />);
    fireEvent.click(await readySend());
    fireEvent.click(await screen.findByRole('button', { name: RECORDED_ASK_SEND_COPY.cancel }));
    await act(async () => {
      state.fakeCompile!.resolve!({ status: 'answered', turns: 1, cacheKey: 'k', answer: { answers: [{ stepId: automation().steps[0]!.id, choice: 1 }] }, constraints: [] });
    });
    await waitFor(() => expect(screen.queryByRole('button', { name: RECORDED_ASK_SEND_COPY.cancel })).toBeNull());
    expect(onDecided).not.toHaveBeenCalled();
  });
});

describe('finding 6: the card states what is sent, and the shown text is what is sent', () => {
  it('with the picture ticked and shown, the line names the picture, what the command adds, and never says no photo is sent', async () => {
    state.ai = recordingAi().ai;
    const { container } = render(<RecordedAskModelCard automation={automation()} contexts={new Map()} documentId="d1" onDecided={() => undefined} raster={RASTER} />);
    await readySend();
    expect(container.textContent).toContain(RECORDED_ASK_SEND_COPY.whatIsSent);
    expect(container.textContent).toMatch(/’s own program on this Mac adds/u);
    fireEvent.click(await screen.findByRole('checkbox', { name: RECORDED_PICTURE_COPY.tick }));
    await screen.findByRole('img', { name: RECORDED_PICTURE_COPY.thumbnail });
    expect(container.textContent).toContain(RECORDED_ASK_SEND_COPY.whatIsSentWithPicture);
    expect(container.textContent).not.toContain('No photo is sent.');
  });

  it('review 1: the photo goes away while the picture is ticked: text only is said and Send works', async () => {
    const { ai, sent } = recordingAi();
    state.ai = ai;
    const auto = automation();
    const { rerender, container } = render(<RecordedAskModelCard automation={auto} contexts={new Map()} documentId="d1" onDecided={() => undefined} raster={RASTER} />);
    fireEvent.click(await screen.findByRole('checkbox', { name: RECORDED_PICTURE_COPY.tick }));
    await screen.findByRole('img', { name: RECORDED_PICTURE_COPY.thumbnail });
    rerender(<RecordedAskModelCard automation={auto} contexts={new Map()} documentId="d1" onDecided={() => undefined} raster={null} />);
    expect(screen.queryByRole('checkbox', { name: RECORDED_PICTURE_COPY.tick })).toBeNull();
    const send = await readySend();
    expect(container.textContent).toContain(RECORDED_ASK_SEND_COPY.whatIsSent);
    expect(container.textContent).not.toContain(RECORDED_ASK_SEND_COPY.whatIsSentPictureWaiting);
    const shown = shownText(container);
    fireEvent.click(send);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.prompt).toBe(shown);
    expect(sent[0]!.images).toHaveLength(0);
  });

  for (const withPicture of [false, true]) {
    it(`decide card, ${withPicture ? 'with' : 'without'} a picture: the shown text is byte-equal to the sent prompt`, async () => {
      const { ai, sent } = recordingAi();
      state.ai = ai;
      const { container } = render(<RecordedAskModelCard automation={automation()} contexts={new Map()} documentId="d1" onDecided={() => undefined} raster={RASTER} />);
      if (withPicture) {
        fireEvent.click(await screen.findByRole('checkbox', { name: RECORDED_PICTURE_COPY.tick }));
        await screen.findByRole('img', { name: RECORDED_PICTURE_COPY.thumbnail });
      }
      const send = await readySend();
      const shown = shownText(container);
      expect(shown).not.toBeNull();
      fireEvent.click(send);
      await waitFor(() => expect(sent).toHaveLength(1));
      expect(sent[0]!.prompt).toBe(shown);
      expect(sent[0]!.images).toHaveLength(withPicture ? 1 : 0);
      expect(container.textContent).not.toContain(withPicture ? 'No photo is sent.' : RECORDED_ASK_SEND_COPY.whatIsSentWithPicture);
    });
  }

  for (const count of [0, 1, RECORDED_AUTOMATION_LIMITS.maxConstraints, RECORDED_AUTOMATION_LIMITS.maxConstraints + 2]) {
    it(`steering card, ${count} phrase(s): the shown text is byte-equal to the sent prompt`, async () => {
      const { ai, sent } = recordingAi('{"mappings":[]}');
      state.ai = ai;
      const phrases = Array.from({ length: count }, (_, index) => `rule alpha ${index + 1}`);
      const { container } = render(<RecordedSteerAskCard automation={automation()} documentId="d1" onKeep={() => undefined} phrases={phrases} />);
      const send = await screen.findByRole('button', { name: RECORDED_ASK_SEND_COPY.send }) as HTMLButtonElement;
      const shown = shownText(container);
      if (count === 0) {
        expect(shown).toBeNull();
        expect(send.disabled).toBe(true);
        fireEvent.click(send);
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
        expect(sent).toHaveLength(0);
        return;
      }
      fireEvent.click(send);
      await waitFor(() => expect(sent).toHaveLength(1));
      expect(sent[0]!.prompt).toBe(shown);
      expect(sent[0]!.images).toHaveLength(0);
      const kept = Math.min(count, RECORDED_AUTOMATION_LIMITS.maxConstraints);
      expect(shown).toContain(`${kept - 1}: "rule alpha ${kept}"`);
      expect(shown).not.toContain(`"rule alpha ${kept + 1}"`);
    });
  }
});
