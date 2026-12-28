// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { createElement } from 'react';

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createAspectFitPreprocess,
  createLocalSegmentationSelectionCandidate,
  type LocalSegmentationSourceBinding,
} from '@/lib/automation/spatial/localSegmentation';
import type { Selection } from '@/model/Selection';

import { circleItRingGestureFinishedV1 } from '@/ui/canvas/hooks/useCanvasInteraction';
import type { CanvasInteraction } from '@/ui/canvas/hooks/interactionTypes';
import type { Document as EditorDocument } from '@/model/Document';

import { CircleItCandidateHost } from './CircleItCandidateHost';
import { rankCircleItCandidatesV1, scoreCircleItCandidateV1 } from './circleItCandidateModel';
import { CIRCLE_IT_ACCEPT_LABEL, CIRCLE_IT_FIND_MATCH_LABEL, CIRCLE_IT_NO_MATCH_MESSAGE } from './circleItCopy';
import type { LocalSegmentationRuntime } from './localSegmentationRuntime';

/**
 * CR7 Cut 2 — the ring assist's consent contract.
 *
 * The invariant, in one sentence: **a gesture may never publish a region.**
 * Drawing a ring stages it, choosing a candidate auditions it, and only a press
 * on the labelled `Use Selected Region` control turns either into a live
 * selection. This is AX33's rule (`touchConsentInvariant.test.ts`) applied to
 * the one Circle It surface that lives on the canvas rather than in the Agent
 * Run tree, and it is the surface where the shortcut is most tempting: the
 * pointer-up that finished the ring is RIGHT THERE.
 *
 * Comment interiors are blanked before every source assertion, in the house
 * style — the likeliest place a banned pattern appears in prose is the comment
 * explaining why it is banned.
 */

const HERE = import.meta.dirname ?? __dirname;

function blankComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//gu, (block) => block.replace(/[^\n]/gu, ' '))
    .replace(/^[ \t]*\/\/.*$/gmu, (line) => line.replace(/./gu, ' '));
}

const hostSource = blankComments(readFileSync(join(HERE, 'CircleItCandidateHost.tsx'), 'utf8'));
const interactionSource = blankComments(
  readFileSync(join(HERE, '..', 'hooks', 'useCanvasInteraction.ts'), 'utf8'),
);

/** The pointer-up branches, named exactly so one slice means one branch. */
const RING_BRANCH = '} else if (circleItRingGestureFinishedV1(document, interaction)) {';
const FREEHAND_BRANCH = "} else if (document && interaction?.type === 'lasso' && interaction.mode === 'freehand') {";

afterEach(cleanup);

describe('clause 1 — pointer-up stages, it does not accept', () => {
  it('routes a finished ring to the review surface, before the branch that publishes one', () => {
    const staging = interactionSource.indexOf(RING_BRANCH);
    const publishing = interactionSource.indexOf(FREEHAND_BRANCH);
    expect(staging).toBeGreaterThan(-1);
    expect(publishing).toBeGreaterThan(-1);
    // Order matters: the ring branch must be reached first, or a released ring
    // falls through to the branch that applies a selection.
    expect(staging).toBeLessThan(publishing);
  });

  it('gives the ring no path to a selection at all', () => {
    const start = interactionSource.indexOf(RING_BRANCH);
    const end = interactionSource.indexOf(FREEHAND_BRANCH, start);
    const branch = interactionSource.slice(start, end);
    expect(branch).not.toContain('applySelection');
    expect(branch).not.toContain('rasterizePolygon');
  });
});

describe('clause 1b — the predicate that decides which pointer-up it was', () => {
  const documentStub = { id: 'document-1' } as unknown as EditorDocument;
  const ring = { type: 'lasso', mode: 'ring-assist', points: [{ x: 1, y: 1 }] } as unknown as CanvasInteraction;
  const freehand = { type: 'lasso', mode: 'freehand', points: [{ x: 1, y: 1 }] } as unknown as CanvasInteraction;
  const polygon = { type: 'lasso', mode: 'polygon', points: [{ x: 1, y: 1 }] } as unknown as CanvasInteraction;

  it('recognises a finished ring, which is what routes it to review instead of to a selection', () => {
    expect(circleItRingGestureFinishedV1(documentStub, ring)).toBe(true);
  });

  it('recognises nothing else', () => {
    expect(circleItRingGestureFinishedV1(documentStub, freehand)).toBe(false);
    expect(circleItRingGestureFinishedV1(documentStub, polygon)).toBe(false);
    expect(circleItRingGestureFinishedV1(documentStub, null)).toBe(false);
    expect(circleItRingGestureFinishedV1(null, ring)).toBe(false);
  });
});

describe('clause 2 — the review surface accepts only by a labelled press', () => {
  it('exposes exactly one control that calls the publish path', () => {
    const handlers = hostSource.match(/onClick=\{[a-zA-Z]+\}/gu) ?? [];
    expect(handlers.filter((handler) => handler === 'onClick={accept}')).toHaveLength(1);
  });

  it('carries no gesture handler that could resolve the region', () => {
    for (const banned of [
      'onPointerUp', 'onTouchEnd', 'onTouchStart',
      'onDoubleClick', 'onMouseUp', 'onDragEnd', 'onBlur', 'onMouseLeave',
      'onPointerLeave', 'onPointerEnter', 'onMouseEnter',
    ]) {
      expect(hostSource, `${banned} must not appear on the ring review surface`).not.toContain(banned);
    }
  });

  it('has exactly one pointer handler, and it only stops the press reaching the canvas', () => {
    // The panel sits inside the canvas section, which takes pointer capture, so
    // a real press on the accept control is swallowed without this (proven in
    // Chromium 2026-09-05).
    // The narrow shape is the point: one handler, one statement, no state.
    const handlers = hostSource.match(/onPointer[A-Za-z]+=\{[^}]*\}/gu) ?? [];
    expect(handlers).toEqual(['onPointerDown={(event) => { event.stopPropagation(); }']);
  });

  it('never focuses anything after the press that unmounts it', () => {
    // cr6's fourth phone-path defect: a focus() aimed at a removed node. The
    // caller moves focus to its own next control; this surface does not.
    expect(hostSource).not.toContain('.focus()');
    expect(hostSource).not.toContain('autoFocus');
  });

  it('keeps the publish label on the control that does the publishing', () => {
    const accept = hostSource.slice(hostSource.indexOf('onClick={accept}'));
    expect(accept.slice(0, 400)).toContain('CIRCLE_IT_ACCEPT_LABEL');
    expect(accept.slice(0, 400)).toContain('type="button"');
  });
});

describe('clause 3 — the invariant, driven', () => {
  const LIVE_SOURCE = () => ({
    document: {}, documentId: 'document-1', revision: 1, generation: 1,
    width: 8, height: 8,
  });
  const props = {
    ringPoints: [{ x: 1, y: 1 }, { x: 5, y: 1 }, { x: 5, y: 5 }, { x: 1, y: 5 }],
    width: 8,
    height: 8,
    ringKey: 'ring-1',
    // Null in every case below: the press that publishes never reads the photo's pixels.
    captureSource: () => null,
    sourceNow: () => null,
    onCancel: vi.fn(),
    digestSource: async () => 'a'.repeat(64),
  };

  it('publishes nothing for a pointer sequence over the panel or its rows', async () => {
    const onAccept = vi.fn<(selection: Selection, label: string) => boolean>(() => true);
    render(createElement(CircleItCandidateHost, { ...props, onAccept }));
    const panel = screen.getByTestId('circle-it-candidate-host');

    fireEvent.pointerDown(panel, { pointerId: 1 });
    fireEvent.pointerMove(panel, { pointerId: 1 });
    fireEvent.pointerUp(panel, { pointerId: 1 });
    fireEvent.touchStart(panel);
    fireEvent.touchEnd(panel);
    fireEvent.doubleClick(panel);
    fireEvent.click(screen.getByRole('button', { name: CIRCLE_IT_FIND_MATCH_LABEL }));

    expect(onAccept).not.toHaveBeenCalled();
  });

  it('publishes once, and only for the labelled control', async () => {
    const user = userEvent.setup();
    const onAccept = vi.fn<(selection: Selection, label: string) => boolean>(() => true);
    render(createElement(CircleItCandidateHost, { ...props, sourceNow: LIVE_SOURCE, onAccept }));

    await user.click(screen.getByRole('button', { name: CIRCLE_IT_ACCEPT_LABEL }));
    await waitFor(() => expect(onAccept).toHaveBeenCalledTimes(1));
  });

  it('is operable by keyboard alone, with the same single publish', async () => {
    const user = userEvent.setup();
    const onAccept = vi.fn<(selection: Selection, label: string) => boolean>(() => true);
    render(createElement(CircleItCandidateHost, { ...props, sourceNow: LIVE_SOURCE, onAccept }));

    screen.getByRole('button', { name: CIRCLE_IT_ACCEPT_LABEL }).focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(onAccept).toHaveBeenCalledTimes(1));
  });

  it('puts a match that was found on a smaller copy at its own place on the photo', async () => {
    const user = userEvent.setup();
    const onAccept = vi.fn<(selection: Selection, label: string) => boolean>(() => true);
    const photo = LIVE_SOURCE();
    // The finder says "person" for the top left quarter of what it is shown.
    const logits = new Float32Array(256 * 256 * 6);
    for (let cell = 0; cell < 256 * 256; cell += 1) logits[cell * 6 + (cell < 128 * 256 && cell % 256 < 128 ? 4 : 0)] = 12;
    const createRuntime = () => ({
      initialize: async () => ({ backend: 'wasm' }),
      segmentSelectionSet: async ({ binding, rgba }: { binding: LocalSegmentationSourceBinding; rgba: Uint8Array }) => [{
        kind: 'subject',
        candidate: await createLocalSegmentationSelectionCandidate({
          binding, rgba, logits, kind: 'subject', threshold: 0.55, backend: 'wasm', preprocess: createAspectFitPreprocess(binding.width, binding.height),
        }),
      }],
      dispose: () => undefined,
    }) as unknown as LocalSegmentationRuntime;
    render(createElement(CircleItCandidateHost, {
      ...props, onAccept, createRuntime, sourceNow: () => photo,
      captureSource: () => ({ ...photo, rgba: new Uint8Array(4 * 4 * 4), rgbaWidth: 4, rgbaHeight: 4 }),
    }));

    await user.click(screen.getByRole('button', { name: CIRCLE_IT_FIND_MATCH_LABEL }));
    await waitFor(() => expect(screen.getByRole('radio', { checked: true })).toHaveProperty('value', 'subject'));
    await user.click(screen.getByRole('button', { name: CIRCLE_IT_ACCEPT_LABEL }));
    await waitFor(() => expect(onAccept).toHaveBeenCalledTimes(1));

    // Ring and quarter share x and y from 1 to 3; the edge is one pixel soft.
    const { width, height, data } = onAccept.mock.calls[0]![0];
    expect([width, height]).toEqual([8, 8]);
    expect(data[2 * 8 + 2]).toBeGreaterThan(0.9);
    expect(data[5 * 8 + 5]).toBe(0);
  });

  it('keeps the corner of a found thing that reaches just over the ring', async () => {
    const user = userEvent.setup();
    const onAccept = vi.fn<(selection: Selection, label: string) => boolean>(() => true);
    const photo = LIVE_SOURCE();
    // The ring ends at 5; the thing reaches from 1 to 6.
    const thing = Uint8Array.from({ length: 64 }, (_, i) => (i % 8 >= 1 && i % 8 <= 6 && i >= 8 && i < 56 ? 255 : 0));
    const createRuntime = () => ({ initialize: async () => ({ backend: 'wasm' }), segmentSelectionSet: async () => [], dispose: () => undefined }) as unknown as LocalSegmentationRuntime;
    render(createElement(CircleItCandidateHost, {
      ...props, onAccept, createRuntime, sourceNow: () => photo, findThing: async () => thing,
      captureSource: () => ({ ...photo, rgba: new Uint8Array(8 * 8 * 4), rgbaWidth: 8, rgbaHeight: 8 }),
    }));

    await user.click(screen.getByRole('button', { name: CIRCLE_IT_FIND_MATCH_LABEL }));
    await waitFor(() => expect(screen.getByRole('radio', { checked: true })).toHaveProperty('value', 'thing'));
    await user.click(screen.getByRole('button', { name: CIRCLE_IT_ACCEPT_LABEL }));
    await waitFor(() => expect(onAccept).toHaveBeenCalledTimes(1));
    expect(onAccept.mock.calls[0]![0].data[5 * 8 + 5]).toBeGreaterThan(0.9);
  });

  it('reports no match when background covers the whole ring with no subject inside it', async () => {
    const user = userEvent.setup();
    const photo = LIVE_SOURCE();
    // All pixels are background (channel 0); zero subject pixels exist inside the ring.
    const logits = new Float32Array(256 * 256 * 6);
    for (let cell = 0; cell < 256 * 256; cell += 1) logits[cell * 6] = 12;
    const createRuntime = () => ({
      initialize: async () => ({ backend: 'wasm' }),
      segmentSelectionSet: async ({ binding, rgba }: { binding: LocalSegmentationSourceBinding; rgba: Uint8Array }) => [{
        kind: 'background',
        candidate: await createLocalSegmentationSelectionCandidate({
          binding, rgba, logits, kind: 'background', threshold: 0.55, backend: 'wasm', preprocess: createAspectFitPreprocess(binding.width, binding.height),
        }),
      }],
      dispose: () => undefined,
    }) as unknown as LocalSegmentationRuntime;
    render(createElement(CircleItCandidateHost, {
      ...props, onAccept: vi.fn(() => true), createRuntime, sourceNow: () => photo,
      captureSource: () => ({ ...photo, rgba: new Uint8Array(4 * 4 * 4), rgbaWidth: 4, rgbaHeight: 4 }),
    }));

    await user.click(screen.getByRole('button', { name: CIRCLE_IT_FIND_MATCH_LABEL }));
    await waitFor(() => expect(screen.getByText(CIRCLE_IT_NO_MATCH_MESSAGE)).toBeTruthy());
    expect(screen.queryByRole('radiogroup')).toBeNull();
  });

  it('selects the thing in the ring where the people model sees only background', async () => {
    const user = userEvent.setup();
    const onAccept = vi.fn<(selection: Selection, label: string) => boolean>(() => true);
    const photo = LIVE_SOURCE();
    const createRuntime = () => ({ initialize: async () => ({ backend: 'wasm' }), segmentSelectionSet: async () => [], dispose: () => undefined }) as unknown as LocalSegmentationRuntime;
    // Two pixels of 64, far less of the ring than a person would fill.
    const findThing = async () => { const plane = new Uint8Array(64); plane[2 * 8 + 2] = 255; plane[3 * 8 + 2] = 255; return plane; };
    render(createElement(CircleItCandidateHost, {
      ...props, onAccept, createRuntime, findThing, sourceNow: () => photo, captureSource: () => ({ ...photo, rgba: new Uint8Array(8 * 8 * 4), rgbaWidth: 8, rgbaHeight: 8 }),
    }));

    await user.click(screen.getByRole('button', { name: CIRCLE_IT_FIND_MATCH_LABEL }));
    await waitFor(() => expect(screen.getByRole('radio', { checked: true })).toHaveProperty('value', 'thing'));
    await user.click(screen.getByRole('button', { name: CIRCLE_IT_ACCEPT_LABEL }));
    await waitFor(() => expect(onAccept).toHaveBeenCalledTimes(1));
    expect(onAccept.mock.calls[0]![0].data[4 * 8 + 4]).toBeLessThan(0.5);
  });

  it('excludes unsplit background before ranking so an eligible runner-up wins', () => {
    const ring = new Uint8Array(100);
    ring.fill(255, 0, 50);
    const fullBackground = new Uint8Array(100).fill(255);
    const sky = new Uint8Array(100);
    sky.fill(255, 0, 40);

    const bgScore = scoreCircleItCandidateV1('background', ring, fullBackground);
    const skyScore = scoreCircleItCandidateV1('sky-estimate', ring, sky);
    expect(bgScore.eligible).toBe(false);
    expect(skyScore.eligible).toBe(true);
    expect(rankCircleItCandidatesV1([bgScore, skyScore]).suggested).toBe('sky-estimate');
  });

  it('hides the radio list on no-match even when an ineligible partial candidate exists', async () => {
    const user = userEvent.setup();
    const photo = LIVE_SOURCE();
    // Only a tiny corner of the ring (below 50% ring coverage, above 0.5%) is subject.
    const logits = new Float32Array(256 * 256 * 6);
    for (let y = 0; y < 256; y += 1) {
      for (let x = 0; x < 256; x += 1) {
        const isSmallSubject = x >= 64 && x < 100 && y >= 64 && y < 100;
        logits[(y * 256 + x) * 6 + (isSmallSubject ? 4 : 0)] = 12;
      }
    }
    const createRuntime = () => ({
      initialize: async () => ({ backend: 'wasm' }),
      segmentSelectionSet: async ({ binding, rgba }: { binding: LocalSegmentationSourceBinding; rgba: Uint8Array }) => [{
        kind: 'subject',
        candidate: await createLocalSegmentationSelectionCandidate({
          binding, rgba, logits, kind: 'subject', threshold: 0.55, backend: 'wasm', preprocess: createAspectFitPreprocess(binding.width, binding.height),
        }),
      }],
      dispose: () => undefined,
    }) as unknown as LocalSegmentationRuntime;
    render(createElement(CircleItCandidateHost, {
      ...props, onAccept: vi.fn(() => true), createRuntime, sourceNow: () => photo,
      captureSource: () => ({ ...photo, rgba: new Uint8Array(4 * 4 * 4), rgbaWidth: 4, rgbaHeight: 4 }),
    }));

    await user.click(screen.getByRole('button', { name: CIRCLE_IT_FIND_MATCH_LABEL }));
    await waitFor(() => expect(screen.getByText(CIRCLE_IT_NO_MATCH_MESSAGE)).toBeTruthy());
    expect(screen.queryByRole('radiogroup')).toBeNull();
  });
});
