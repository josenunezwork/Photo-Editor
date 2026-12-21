// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';

import {
  consumeLocalSegmentationSelectionAcceptanceToken,
  createLocalSegmentationSelectionCandidate,
  type LocalSegmentationSelectionCandidateKind,
  type LocalSegmentationSourceBinding,
} from '@/lib/automation/spatial/localSegmentation';
import type { PointShape, Selection } from '@/model/Selection';

import {
  SELECTION_HUD_BOTTOM_INSET_CLASS,
  VIEW_BAR_BOTTOM_INSET_STYLE,
  VIEW_BAR_HEIGHT_REM,
} from '@/ui/canvas/overlay/canvasCornerSeats';
import { CircleItCandidateHost } from './CircleItCandidateHost';
import {
  CIRCLE_IT_ACCEPT_LABEL,
  CIRCLE_IT_BACKGROUND_LABEL,
  CIRCLE_IT_CANCEL_LABEL,
  CIRCLE_IT_COLD_FAILURE_MESSAGE,
  CIRCLE_IT_DRAW_AGAIN_LABEL,
  CIRCLE_IT_FIND_MATCH_LABEL,
  CIRCLE_IT_MATCHING_STATUS,
  CIRCLE_IT_MATCH_SELECTION_LABEL,
  CIRCLE_IT_NO_MATCH_MESSAGE,
  CIRCLE_IT_RING_LABEL,
  CIRCLE_IT_SKIN_LABEL,
  CIRCLE_IT_SKY_EXPLANATION,
  CIRCLE_IT_SKY_LABEL,
  CIRCLE_IT_STALE_MESSAGE,
  CIRCLE_IT_SUBJECT_LABEL,
} from './circleItCopy';

import type { LocalSegmentationRuntime } from './localSegmentationRuntime';

afterEach(cleanup);

const SIZE = 8;
const PIXELS = SIZE * SIZE;

/*
 * The model's six fixed classes: 0 is background, 1..5 aggregate to subject,
 * and 2..3 are the skin bits. Building logits by class lets these tests exercise
 * the SHIPPED derivation (`createLocalSegmentationSelectionCandidate`) rather
 * than a fake that would agree with any implementation.
 */
function logitsForClasses(classOf: (x: number, y: number) => number): Float32Array {
  const logits = new Float32Array(256 * 256 * 6);
  for (let index = 0; index < 256 * 256; index += 1) logits[index * 6] = 10;
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const modelX = Math.floor((x + 0.5) * (256 / SIZE));
      const modelY = Math.floor((y + 0.5) * (256 / SIZE));
      const klass = classOf(x, y);
      const base = (modelY * 256 + modelX) * 6;
      for (let k = 0; k < 6; k += 1) logits[base + k] = k === klass ? 10 : 0;
    }
  }
  return logits;
}

/**
 * Left quarter is skin (class 2, which is also a subject bit), the next quarter
 * is subject-but-not-skin (class 1), the right half is background (class 0).
 * The three candidates are therefore genuinely different masks — a fixture in
 * which subject and skin coincide would tie, and a tie suggests nothing.
 */
const HALF_SKIN = logitsForClasses((x) => (x < SIZE / 4 ? 2 : x < SIZE / 2 ? 1 : 0));

function rgba(blueTop: boolean): Uint8Array {
  const bytes = new Uint8Array(PIXELS * 4);
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const p = (y * SIZE + x) * 4;
      const sky = blueTop && y < 2;
      bytes[p] = sky ? 120 : 200;
      bytes[p + 1] = sky ? 150 : 40;
      bytes[p + 2] = sky ? 240 : 30;
      bytes[p + 3] = 255;
    }
  }
  return bytes;
}

/*
 * One stable identity across captures, exactly like the shipped
 * `captureLocalSegmentationSource`, which returns the live store document. A
 * fixture that minted a fresh object per capture would make every acceptance
 * look like a document change and hide every other bug behind `stale`.
 */
const DOCUMENT_IDENTITY = Object.freeze({});
const source = (pixels = rgba(false)) => ({
  document: DOCUMENT_IDENTITY, documentId: 'document-1', revision: 1, generation: 1,
  width: SIZE, height: SIZE, rgba: pixels,
});

/**
 * A ring whose polygon runs x = 1..5, so the covered pixel columns are 1..4.
 * Subject is columns 0..3, so the ring, the candidate, and their intersection
 * are three DIFFERENT shapes — which is what lets a test tell a ring-only
 * publish and a candidate-only publish apart from the real one.
 */
const LEFT_RING: readonly PointShape[] = [
  { x: 1, y: 0 }, { x: 5, y: 0 }, { x: 5, y: SIZE }, { x: 1, y: SIZE },
];

/** A 2 x 2 ring: too small to clear IoU against any whole-document candidate. */
const TINY_RING: readonly PointShape[] = [
  { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 },
];

interface FakeRuntime {
  readonly runtime: LocalSegmentationRuntime;
  readonly setCalls: { kinds: readonly LocalSegmentationSelectionCandidateKind[] }[];
}

function fakeRuntime(options: {
  readonly logits?: Float32Array;
  readonly initialize?: () => Promise<unknown>;
  readonly pixels?: Uint8Array;
  readonly hold?: { readonly promise: Promise<void> };
} = {}): FakeRuntime {
  const setCalls: { kinds: readonly LocalSegmentationSelectionCandidateKind[] }[] = [];
  const logits = options.logits ?? HALF_SKIN;
  const runtime = {
    initialize: options.initialize ?? (async () => ({ backend: 'wasm' as const })),
    dispose: vi.fn(),
    segmentSelection: vi.fn(),
    segmentSelectionSet: async (input: {
      binding: LocalSegmentationSourceBinding;
      rgba: Uint8Array;
      kinds: readonly LocalSegmentationSelectionCandidateKind[];
    }) => {
      setCalls.push({ kinds: input.kinds });
      if (options.hold) await options.hold.promise;
      const derived = [];
      for (const kind of input.kinds) {
        try {
          derived.push({
            kind,
            candidate: await createLocalSegmentationSelectionCandidate({
              binding: input.binding, kind, threshold: 0.55, backend: 'wasm',
              preprocess: {
                kind: 'rgba8-aspect-fit-letterbox-256-v1', sourceWidth: SIZE, sourceHeight: SIZE,
                resizedWidth: 256, resizedHeight: 256, padLeft: 0, padTop: 0,
              },
              logits, rgba: options.pixels ?? input.rgba,
            }),
          });
        } catch { /* an empty candidate is omitted, never a failed set */ }
      }
      return derived;
    },
  } as unknown as LocalSegmentationRuntime;
  return { runtime, setCalls };
}

function props(overrides: Partial<ComponentProps<typeof CircleItCandidateHost>> = {}) {
  return {
    ringPoints: LEFT_RING,
    width: SIZE,
    height: SIZE,
    ringKey: 'ring-1',
    captureSource: vi.fn(() => source()),
    onAccept: vi.fn(() => true),
    onCancel: vi.fn(),
    onDrawAgain: vi.fn(),
    digestSource: async () => 'a'.repeat(64),
    ...overrides,
  };
}

describe('Circle It candidate host — nothing runs without an explicit action', () => {
  it('does not fetch, compile, or infer until Find Local Match is pressed', async () => {
    const fake = fakeRuntime();
    const initialize = vi.fn(async () => ({ backend: 'wasm' as const }));
    (fake.runtime as unknown as { initialize: unknown }).initialize = initialize;
    render(<CircleItCandidateHost {...props({ createRuntime: () => fake.runtime })} />);

    expect(initialize).not.toHaveBeenCalled();
    expect(fake.setCalls).toHaveLength(0);
    expect(screen.getByRole('button', { name: CIRCLE_IT_FIND_MATCH_LABEL })).toBeTruthy();
  });

  it('offers the keyboard wording when the region came from a selection, not a ring', () => {
    render(<CircleItCandidateHost {...props({ fromRing: false, onDrawAgain: undefined })} />);
    expect(screen.getByRole('button', { name: CIRCLE_IT_MATCH_SELECTION_LABEL })).toBeTruthy();
    expect(screen.queryByRole('button', { name: CIRCLE_IT_DRAW_AGAIN_LABEL })).toBeNull();
  });

  it('derives every candidate from exactly one inference over one capture', async () => {
    const user = userEvent.setup();
    const fake = fakeRuntime();
    const capture = vi.fn(() => source());
    render(<CircleItCandidateHost {...props({ captureSource: capture, createRuntime: () => fake.runtime })} />);

    await user.click(screen.getByRole('button', { name: CIRCLE_IT_FIND_MATCH_LABEL }));
    await screen.findByRole('radio', { name: new RegExp(CIRCLE_IT_SUBJECT_LABEL) });
    expect(fake.setCalls).toHaveLength(1);
    expect(capture).toHaveBeenCalledTimes(1);
    expect(fake.setCalls[0]!.kinds).toEqual(['subject', 'background', 'skin']);
  });
});

describe('Circle It candidate host — choosing is not accepting', () => {
  it('reads Cancel, Draw Again, then the filled Use Selected Region last, right-aligned', async () => {
    const user = userEvent.setup();
    render(<CircleItCandidateHost {...props({ createRuntime: () => fakeRuntime().runtime })} />);
    await user.click(screen.getByRole('button', { name: CIRCLE_IT_FIND_MATCH_LABEL }));
    await screen.findByRole('radio', { name: new RegExp(CIRCLE_IT_SUBJECT_LABEL) });
    const accept = screen.getByRole('button', { name: CIRCLE_IT_ACCEPT_LABEL });
    const footer = accept.parentElement!;
    expect([...footer.querySelectorAll('button')].map(button => button.textContent)).toEqual([CIRCLE_IT_CANCEL_LABEL, CIRCLE_IT_DRAW_AGAIN_LABEL, CIRCLE_IT_ACCEPT_LABEL]);
    expect(footer.classList.contains('justify-end')).toBe(true);
    expect(screen.getByRole('button', { name: CIRCLE_IT_CANCEL_LABEL }).classList.contains('ml-auto')).toBe(false);
  });

  it('pre-selects the ranked winner and publishes nothing until the labelled press', async () => {
    const user = userEvent.setup();
    const onAccept = vi.fn(() => true);
    render(<CircleItCandidateHost {...props({ createRuntime: () => fakeRuntime().runtime, onAccept })} />);

    await user.click(screen.getByRole('button', { name: CIRCLE_IT_FIND_MATCH_LABEL }));
    const subject = await screen.findByRole('radio', { name: new RegExp(CIRCLE_IT_SUBJECT_LABEL) });
    expect((subject as HTMLInputElement).checked).toBe(true);
    expect(onAccept).not.toHaveBeenCalled();

    await user.click(screen.getByRole('radio', { name: new RegExp(CIRCLE_IT_SKIN_LABEL) }));
    expect(onAccept).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: CIRCLE_IT_ACCEPT_LABEL }));
    await waitFor(() => expect(onAccept).toHaveBeenCalledTimes(1));
  });

  it('publishes the ring intersected with the chosen candidate — neither one alone', async () => {
    const user = userEvent.setup();
    let published: Selection | null = null;
    let label = '';
    const onAccept = vi.fn((selection: Selection, candidateLabel: string) => { published = selection; label = candidateLabel; return true; });
    render(<CircleItCandidateHost {...props({ createRuntime: () => fakeRuntime().runtime, onAccept })} />);

    await user.click(screen.getByRole('button', { name: CIRCLE_IT_FIND_MATCH_LABEL }));
    await screen.findByRole('radio', { name: new RegExp(CIRCLE_IT_SUBJECT_LABEL) });
    await user.click(screen.getByRole('button', { name: CIRCLE_IT_ACCEPT_LABEL }));

    await waitFor(() => expect(published).not.toBeNull());
    const row = 4 * SIZE;
    // Column 4 is inside the ring and outside Subject: a ring-only publish
    // would have selected it. The 1 px feather leaves only a trace.
    expect(published!.data[row + 4]).toBeLessThan(0.1);
    // Column 0 is inside Subject and outside the ring: a candidate-only publish
    // would have selected it.
    expect(published!.data[row + 0]).toBeLessThan(0.1);
    // Columns 2 and 3 are in both, and survive the feather essentially intact.
    expect(published!.data[row + 2]).toBeGreaterThan(0.99);
    expect(published!.data[row + 3]).toBeGreaterThan(0.9);
    expect(label).toBe(CIRCLE_IT_SUBJECT_LABEL);
  });

  it('keeps the ring publishable with no model result at all', async () => {
    const user = userEvent.setup();
    let published: Selection | null = null;
    let label = '';
    const onAccept = vi.fn((selection: Selection, candidateLabel: string) => { published = selection; label = candidateLabel; return true; });
    render(<CircleItCandidateHost {...props({ onAccept })} />);

    await user.click(screen.getByRole('button', { name: CIRCLE_IT_ACCEPT_LABEL }));
    await waitFor(() => expect(published).not.toBeNull());
    const row = 4 * SIZE;
    // The whole ring, columns 1..4, with nothing removed by a candidate: the
    // column Subject would have cut is still selected here.
    expect(published!.data[row + 4]).toBeGreaterThan(0.9);
    expect(published!.data[row + 3]).toBeGreaterThan(0.99);
    expect(label).toBe(CIRCLE_IT_RING_LABEL);
  });
});

describe('Circle It candidate host — the raw ring survives every model outcome', () => {
  it('says so and keeps the ring selected when nothing clears both thresholds', async () => {
    const user = userEvent.setup();
    // Every pixel is subject: Background and Skin derive empty and are omitted,
    // and Subject covers the whole document, so a 2 x 2 ring scores IoU 0.06.
    const everythingSubject = logitsForClasses(() => 1);
    render(<CircleItCandidateHost {...props({
      createRuntime: () => fakeRuntime({ logits: everythingSubject }).runtime,
      ringPoints: TINY_RING,
    })} />);

    await user.click(screen.getByRole('button', { name: CIRCLE_IT_FIND_MATCH_LABEL }));
    await screen.findByText(CIRCLE_IT_NO_MATCH_MESSAGE);
    expect((screen.getByRole('radio', { name: new RegExp(CIRCLE_IT_RING_LABEL) }) as HTMLInputElement).checked).toBe(true);
  });

  it('reports a cold or failed runtime without disabling the ring actions', async () => {
    const user = userEvent.setup();
    const fake = fakeRuntime({ initialize: async () => { throw new Error('offline'); } });
    render(<CircleItCandidateHost {...props({ createRuntime: () => fake.runtime })} />);

    await user.click(screen.getByRole('button', { name: CIRCLE_IT_FIND_MATCH_LABEL }));
    await screen.findByText(CIRCLE_IT_COLD_FAILURE_MESSAGE);
    for (const label of [CIRCLE_IT_ACCEPT_LABEL, CIRCLE_IT_DRAW_AGAIN_LABEL, CIRCLE_IT_CANCEL_LABEL]) {
      expect((screen.getByRole('button', { name: label }) as HTMLButtonElement).disabled).toBe(false);
    }
  });

  it('announces the busy transition once, and never a pointer move', async () => {
    const user = userEvent.setup();
    const announce = vi.fn();
    render(<CircleItCandidateHost {...props({ announce, createRuntime: () => fakeRuntime().runtime })} />);
    await user.click(screen.getByRole('button', { name: CIRCLE_IT_FIND_MATCH_LABEL }));
    await screen.findByRole('radio', { name: new RegExp(CIRCLE_IT_SUBJECT_LABEL) });
    expect(announce.mock.calls.map((call) => call[0])).toContain(CIRCLE_IT_MATCHING_STATUS);
    expect(announce).toHaveBeenCalledTimes(2);
  });
});

describe('Circle It candidate host — sky is opt-in and labelled', () => {
  it('is absent unless the person explicitly asked for sky', async () => {
    const user = userEvent.setup();
    render(<CircleItCandidateHost {...props({ createRuntime: () => fakeRuntime().runtime })} />);
    await user.click(screen.getByRole('button', { name: CIRCLE_IT_FIND_MATCH_LABEL }));
    await screen.findByRole('radio', { name: new RegExp(CIRCLE_IT_SUBJECT_LABEL) });
    expect(screen.queryByRole('radio', { name: new RegExp('Sky') })).toBeNull();
    expect(screen.queryByText(CIRCLE_IT_SKY_EXPLANATION)).toBeNull();
  });

  it('carries its experimental label and explanation when it is asked for', async () => {
    const user = userEvent.setup();
    const pixels = rgba(true);
    const fake = fakeRuntime({ logits: logitsForClasses(() => 0), pixels });
    render(<CircleItCandidateHost {...props({
      captureSource: () => source(pixels),
      createRuntime: () => fake.runtime,
      skyRequested: true,
    })} />);

    await user.click(screen.getByRole('button', { name: CIRCLE_IT_FIND_MATCH_LABEL }));
    await screen.findByRole('radio', { name: new RegExp(CIRCLE_IT_SKY_LABEL.replace(/[()]/g, '\\$&')) });
    expect(fake.setCalls[0]!.kinds).toContain('sky-estimate');
    expect(screen.getByText(CIRCLE_IT_SKY_EXPLANATION)).toBeTruthy();
  });

  it('never offers a face candidate', async () => {
    const user = userEvent.setup();
    render(<CircleItCandidateHost {...props({ createRuntime: () => fakeRuntime().runtime, skyRequested: true })} />);
    await user.click(screen.getByRole('button', { name: CIRCLE_IT_FIND_MATCH_LABEL }));
    await screen.findByRole('radio', { name: new RegExp(CIRCLE_IT_SUBJECT_LABEL) });
    expect(screen.queryByRole('radio', { name: /face/i })).toBeNull();
  });
});

describe('Circle It candidate host — staleness and the one-way latch', () => {
  function deferredAcceptanceConsumer() {
    let release = () => {};
    let settle = () => {};
    const released = new Promise<void>((resolve) => { release = resolve; });
    const settled = new Promise<void>((resolve) => { settle = resolve; });
    const consumeAcceptanceToken = vi.fn(async (...args: Parameters<typeof consumeLocalSegmentationSelectionAcceptanceToken>) => {
      await released;
      try {
        return await consumeLocalSegmentationSelectionAcceptanceToken(...args);
      } finally {
        settle();
      }
    });
    return { consumeAcceptanceToken, release, settled };
  }

  it('refuses acceptance once the bound document has moved under the candidate', async () => {
    const user = userEvent.setup();
    let revision = 1;
    const onAccept = vi.fn(() => true);
    render(<CircleItCandidateHost {...props({
      captureSource: () => ({ ...source(), revision }),
      createRuntime: () => fakeRuntime().runtime,
      onAccept,
    })} />);

    await user.click(screen.getByRole('button', { name: CIRCLE_IT_FIND_MATCH_LABEL }));
    await screen.findByRole('radio', { name: new RegExp(CIRCLE_IT_SUBJECT_LABEL) });
    revision = 2;
    // The mint revalidates against the binding captured with the candidate; a
    // changed revision makes the acceptance un-mintable, not merely unwise.
    await user.click(screen.getByRole('button', { name: CIRCLE_IT_ACCEPT_LABEL }));
    await screen.findByText(CIRCLE_IT_STALE_MESSAGE);
    expect(onAccept).not.toHaveBeenCalled();
  });

  it('lets a remount match again while the first flight is still pending', async () => {
    const user = userEvent.setup();
    let release = () => {};
    const hold = { promise: new Promise<void>((resolve) => { release = resolve; }) };
    const first = fakeRuntime({ hold });
    const second = fakeRuntime();
    const view = render(<CircleItCandidateHost {...props({ createRuntime: () => first.runtime })} />);
    await user.click(screen.getByRole('button', { name: CIRCLE_IT_FIND_MATCH_LABEL }));
    await screen.findByText(CIRCLE_IT_MATCHING_STATUS);

    view.unmount();
    render(<CircleItCandidateHost {...props({ createRuntime: () => second.runtime })} />);
    release();

    await user.click(screen.getByRole('button', { name: CIRCLE_IT_FIND_MATCH_LABEL }));
    await screen.findByRole('radio', { name: new RegExp(CIRCLE_IT_SUBJECT_LABEL) });
    expect(second.setCalls).toHaveLength(1);
  });

  it('drops everything derived from a ring that has been redrawn', async () => {
    const user = userEvent.setup();
    const view = render(<CircleItCandidateHost {...props({ createRuntime: () => fakeRuntime().runtime })} />);
    await user.click(screen.getByRole('button', { name: CIRCLE_IT_FIND_MATCH_LABEL }));
    await screen.findByRole('radio', { name: new RegExp(CIRCLE_IT_SUBJECT_LABEL) });

    view.rerender(<CircleItCandidateHost {...props({ createRuntime: () => fakeRuntime().runtime, ringKey: 'ring-2' })} />);
    await waitFor(() => expect(screen.queryByRole('radio', { name: new RegExp(CIRCLE_IT_SUBJECT_LABEL) })).toBeNull());
    expect(screen.getByRole('button', { name: CIRCLE_IT_FIND_MATCH_LABEL })).toBeTruthy();
  });

  it('never publishes a deferred semantic acceptance after Draw Again unmounts its review', async () => {
    const user = userEvent.setup();
    const deferred = deferredAcceptanceConsumer();
    const onAccept = vi.fn(() => true);
    const onDrawAgain = vi.fn();
    const view = render(<CircleItCandidateHost {...props({
      consumeAcceptanceToken: deferred.consumeAcceptanceToken,
      createRuntime: () => fakeRuntime().runtime,
      onAccept,
      onDrawAgain,
    })} />);

    await user.click(screen.getByRole('button', { name: CIRCLE_IT_FIND_MATCH_LABEL }));
    await screen.findByRole('radio', { name: new RegExp(CIRCLE_IT_SUBJECT_LABEL) });
    await user.click(screen.getByRole('button', { name: CIRCLE_IT_ACCEPT_LABEL }));
    await waitFor(() => expect(deferred.consumeAcceptanceToken).toHaveBeenCalledTimes(1));

    await user.click(screen.getByRole('button', { name: CIRCLE_IT_DRAW_AGAIN_LABEL }));
    view.unmount();
    deferred.release();
    await deferred.settled;
    await Promise.resolve();
    expect(onDrawAgain).toHaveBeenCalledTimes(1);
    expect(onAccept).not.toHaveBeenCalled();
  });

  it('does not deliver an old semantic acceptance to a replacement ring or callback', async () => {
    const user = userEvent.setup();
    const deferred = deferredAcceptanceConsumer();
    const oldAccept = vi.fn(() => true);
    const newAccept = vi.fn(() => true);
    const view = render(<CircleItCandidateHost {...props({
      consumeAcceptanceToken: deferred.consumeAcceptanceToken,
      createRuntime: () => fakeRuntime().runtime,
      onAccept: oldAccept,
    })} />);

    await user.click(screen.getByRole('button', { name: CIRCLE_IT_FIND_MATCH_LABEL }));
    await screen.findByRole('radio', { name: new RegExp(CIRCLE_IT_SUBJECT_LABEL) });
    await user.click(screen.getByRole('button', { name: CIRCLE_IT_ACCEPT_LABEL }));
    await waitFor(() => expect(deferred.consumeAcceptanceToken).toHaveBeenCalledTimes(1));

    view.rerender(<CircleItCandidateHost {...props({
      consumeAcceptanceToken: deferred.consumeAcceptanceToken,
      createRuntime: () => fakeRuntime().runtime,
      onAccept: newAccept,
      ringKey: 'ring-2',
    })} />);
    deferred.release();
    await deferred.settled;
    await Promise.resolve();
    expect(oldAccept).not.toHaveBeenCalled();
    expect(newAccept).not.toHaveBeenCalled();
  });

  it('does not publish after Cancel while token consumption is pending', async () => {
    const user = userEvent.setup();
    const deferred = deferredAcceptanceConsumer();
    const onAccept = vi.fn(() => true);
    const onCancel = vi.fn();
    render(<CircleItCandidateHost {...props({
      consumeAcceptanceToken: deferred.consumeAcceptanceToken,
      createRuntime: () => fakeRuntime().runtime,
      onAccept,
      onCancel,
    })} />);

    await user.click(screen.getByRole('button', { name: CIRCLE_IT_FIND_MATCH_LABEL }));
    await screen.findByRole('radio', { name: new RegExp(CIRCLE_IT_SUBJECT_LABEL) });
    await user.click(screen.getByRole('button', { name: CIRCLE_IT_ACCEPT_LABEL }));
    await waitFor(() => expect(deferred.consumeAcceptanceToken).toHaveBeenCalledTimes(1));
    await user.click(screen.getByRole('button', { name: CIRCLE_IT_CANCEL_LABEL }));
    deferred.release();
    await deferred.settled;
    await Promise.resolve();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onAccept).not.toHaveBeenCalled();
  });

  it('does not publish a candidate that was replaced while acceptance was pending', async () => {
    const user = userEvent.setup();
    const deferred = deferredAcceptanceConsumer();
    const onAccept = vi.fn(() => true);
    render(<CircleItCandidateHost {...props({
      consumeAcceptanceToken: deferred.consumeAcceptanceToken,
      createRuntime: () => fakeRuntime().runtime,
      onAccept,
    })} />);

    await user.click(screen.getByRole('button', { name: CIRCLE_IT_FIND_MATCH_LABEL }));
    await screen.findByRole('radio', { name: new RegExp(CIRCLE_IT_SUBJECT_LABEL) });
    await user.click(screen.getByRole('button', { name: CIRCLE_IT_ACCEPT_LABEL }));
    await waitFor(() => expect(deferred.consumeAcceptanceToken).toHaveBeenCalledTimes(1));
    await user.click(screen.getByRole('radio', { name: new RegExp(CIRCLE_IT_BACKGROUND_LABEL) }));
    deferred.release();
    await deferred.settled;
    await Promise.resolve();
    expect(onAccept).not.toHaveBeenCalled();
  });
});

describe('Circle It candidate host — canvas bottom-bar clearance', () => {
  it('offsets the panel above the floating canvas bottom bar in both pointer tiers and keeps the peek inset', () => {
    render(<CircleItCandidateHost {...props()} />);
    const panel = screen.getByTestId('circle-it-candidate-host');
    const tokens = panel.className.split(/\s+/u);

    for (const expectedToken of SELECTION_HUD_BOTTOM_INSET_CLASS.split(' ')) {
      expect(tokens).toContain(expectedToken);
    }
    expect(panel.style.bottom).toBe('');

    const barSeatRem = Number(/(\d+(?:\.\d+)?)rem/u.exec(VIEW_BAR_BOTTOM_INSET_STYLE.bottom)![1]);
    const fineToken = tokens.find((token) => token.startsWith('bottom-[calc('))!;
    const coarseToken = tokens.find((token) => token.startsWith('[@media(pointer:coarse)]:bottom-[calc('))!;
    expect(Number(/(\d+(?:\.\d+)?)rem/u.exec(fineToken)![1])).toBeGreaterThan(barSeatRem + VIEW_BAR_HEIGHT_REM.fine);
    expect(Number(/(\d+(?:\.\d+)?)rem/u.exec(coarseToken)![1])).toBeGreaterThan(barSeatRem + VIEW_BAR_HEIGHT_REM.coarse);
    expect(fineToken).toContain('var(--agent-canvas-reply-peek-inset,0px)');
    expect(coarseToken).toContain('var(--agent-canvas-reply-peek-inset,0px)');
  });
});
