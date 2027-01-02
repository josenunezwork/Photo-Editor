// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { getPlatformHost, installPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';
import { MAC_APP_URL } from '@/lib/shell/macAppLink';
import { createBlankDocument } from '@/model/Document';
import { usableSetRequest } from './host/askSetWordRouting';
import { AskWebRefusal, ASK_WEB_REFUSAL_COPY, webAskRefusalSentence } from './AskWebRefusal';
import {
  canRefuseInWebBrowser,
  planWebAskRefusal,
  type PlanWebAskRefusalInput,
} from './webAskRefusal';

const doc = createBlankDocument(1200, 900, 'photo.jpg');
const originalHost = getPlatformHost();

function baseInput(text: string, overrides: Partial<PlanWebAskRefusalInput> = {}): PlanWebAskRefusalInput {
  return {
    text,
    document: doc,
    photoStatistics: null,
    availableSetCount: 0,
    setCompiled: null,
    markedArea: false,
    hasTransparentGround: false,
    hasDraft: false,
    editorCommands: [],
    ...overrides,
  };
}

function setInput(text: string, overrides: Partial<PlanWebAskRefusalInput> = {}): PlanWebAskRefusalInput {
  const raw = readAskSetRequest(text, { hasOpenDocument: false, availableSetCount: 5 });
  return baseInput(text, {
    document: null,
    availableSetCount: 5,
    setCompiled: usableSetRequest(raw, text),
    ...overrides,
  });
}

afterEach(() => {
  cleanup();
  installPlatformHost(originalHost);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('canRefuseInWebBrowser', () => {
  it('is true only in a non-agentic browser host and false in the Mac app or agentic browser builds', () => {
    const webOnly = { programBox: null };
    const macAppHost: PlatformHost = {
      ...originalHost,
      programBox: {
        status: vi.fn(async () => ({ ok: true as const, value: { on: false, isForced: false, isKnown: false } })),
        choose: vi.fn(async () => ({ ok: true as const, value: { on: false, isForced: false, isKnown: false } })),
        known: vi.fn(async () => ({ ok: true as const, value: { on: false, isForced: false, isKnown: false } })),
        start: vi.fn(async () => ({ ok: false as const, code: 'unavailable' as const })),
        step: vi.fn(async () => ({ ok: false as const, code: 'unavailable' as const })),
        end: vi.fn(async () => ({ ok: true as const, value: null })),
      },
    };
    expect(canRefuseInWebBrowser(webOnly, false)).toBe(true);
    expect(canRefuseInWebBrowser(webOnly, true)).toBe(false);
    expect(canRefuseInWebBrowser(macAppHost, false)).toBe(false);
    expect(canRefuseInWebBrowser(macAppHost, true)).toBe(false);
  });
});

describe('planWebAskRefusal', () => {
  it('allows wishes that need no browser-missing model', () => {
    for (const wish of [
      'make it blue',
      'crop it square',
      'make it warmer and add a little grain',
      'resize to 1200x800',
      'remove the power line',
      'heal the dust spots',
      'straighten it',
      'hello',
      'undo that',
    ]) {
      expect(planWebAskRefusal(baseInput(wish)), wish).toBeNull();
    }
    expect(planWebAskRefusal(setInput('make all photos brighter and warmer'))).toBeNull();
  });

  it('never refuses when the photo has a transparent ground or the person marked an area by hand', () => {
    for (const wish of [
      'make the background white',
      'add a soft shadow under the product',
      'blur the background',
    ]) {
      expect(planWebAskRefusal(baseInput(wish, { hasTransparentGround: true })), `transparent: ${wish}`).toBeNull();
    }
    for (const wish of [
      'make the jacket green',
      'take the person at the back away',
      'remove this',
      'make the background white',
    ]) {
      expect(planWebAskRefusal(baseInput(wish, { markedArea: true })), `marked: ${wish}`).toBeNull();
    }
  });

  it('refuses wishes that need a vision model the browser lacks, naming the exact model need', () => {
    expect(planWebAskRefusal(baseInput('make the background white'))).toEqual({
      wish: 'make the background white',
      reason: 'cutout',
      part: null,
    });
    expect(planWebAskRefusal(baseInput('blur the background'))).toEqual({
      wish: 'blur the background',
      reason: 'cutout',
      part: null,
    });
    expect(planWebAskRefusal(baseInput('add a soft shadow under the product'))).toEqual({
      wish: 'add a soft shadow under the product',
      reason: 'cutout',
      part: null,
    });
    expect(planWebAskRefusal(baseInput('take the person at the back away'))).toEqual({
      wish: 'take the person at the back away',
      reason: 'remove-and-fill',
      part: null,
    });
    expect(planWebAskRefusal(baseInput('make the jacket green'))).toEqual({
      wish: 'make the jacket green',
      reason: 'find-by-name',
      part: null,
    });
    expect(planWebAskRefusal(baseInput('brighten the red mug'))).toEqual({
      wish: 'brighten the red mug',
      reason: 'find-by-name',
      part: null,
    });
    expect(planWebAskRefusal(baseInput('cut out every product and make stickers'))).toEqual({
      wish: 'cut out every product and make stickers',
      reason: 'cutout',
      part: null,
    });
    expect(planWebAskRefusal(setInput('cut out every product and make stickers'))).toEqual({
      wish: 'cut out every product and make stickers',
      reason: 'cutout',
      part: null,
    });
  });

  it('reports today’s truth for multi-step wishes that need no model but lack a browser road yet', () => {
    for (const wish of [
      'make a poster with this headline in the free space',
      'make six price cards from this list',
    ]) {
      expect(planWebAskRefusal(baseInput(wish)), `photo: ${wish}`).toEqual({
        wish,
        reason: 'missing-road',
        part: null,
      });
      expect(planWebAskRefusal(setInput(wish)), `set: ${wish}`).toEqual({
        wish,
        reason: 'missing-road',
        part: null,
      });
    }
    expect(planWebAskRefusal(setInput('rename every photo by what it shows'))).toEqual({
      wish: 'rename every photo by what it shows',
      reason: 'missing-road',
      part: null,
    });
  });

  it('offers the no-model part as one button when a wish combines a supported part and a model-needing part', () => {
    expect(planWebAskRefusal(baseInput('make it blue and make the background white'))).toEqual({
      wish: 'make it blue and make the background white',
      reason: 'cutout',
      part: { kind: 'photo', label: 'Make it blue', words: 'make it blue' },
    });
    expect(planWebAskRefusal(baseInput('crop it square and take the person at the back away'))).toEqual({
      wish: 'crop it square and take the person at the back away',
      reason: 'remove-and-fill',
      part: { kind: 'photo', label: 'Crop it square', words: 'crop it square' },
    });
    const setCompound = planWebAskRefusal(setInput('make all photos warmer and put them on a white background'));
    expect(setCompound?.reason).toBe('cutout');
    expect(setCompound?.part?.kind).toBe('set');
    if (setCompound?.part?.kind === 'set') {
      expect(setCompound.part.intent.backgroundFill).toBeNull();
      expect(setCompound.part.intent.engineStepWords).toBeNull();
      expect(setCompound.part.intent.directAdjustmentWords).toBeTruthy();
    }
  });
});

describe('AskWebRefusal component', () => {
  it('shows Get the Mac App (new tab), Copy Wish, Edit by Hand, and one supported-part button on Mac browsers', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const onRunPart = vi.fn();
    const onShowEditorPanels = vi.fn();
    const refusal = {
      wish: 'crop it square and take the person at the back away',
      reason: 'remove-and-fill' as const,
      part: { kind: 'photo' as const, label: 'Crop it square', words: 'crop it square' },
    };

    render(
      <AskWebRefusal
        refusal={refusal}
        isMacBrowser={true}
        onRunPart={onRunPart}
        onShowEditorPanels={onShowEditorPanels}
      />,
    );

    expect(screen.getByText(webAskRefusalSentence(refusal, true))).toBeTruthy();
    const macLink = screen.getByRole('link', { name: ASK_WEB_REFUSAL_COPY.getMacApp });
    expect(macLink.getAttribute('href')).toBe(MAC_APP_URL);
    expect(macLink.getAttribute('target')).toBe('_blank');
    expect(macLink.getAttribute('rel')).toBe('noopener noreferrer');
    expect(screen.queryByText(/download/iu)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: ASK_WEB_REFUSAL_COPY.copyWish }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(refusal.wish));
    await waitFor(() => expect(screen.getByRole('button', { name: ASK_WEB_REFUSAL_COPY.copied })).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: ASK_WEB_REFUSAL_COPY.editByHand }));
    expect(onShowEditorPanels).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Crop it square' }));
    expect(onRunPart).toHaveBeenCalledWith(refusal.part);
  });

  it('omits Get the Mac App and names Apple chip + macOS 15 on Windows, Linux, or phone browsers', () => {
    const refusal = {
      wish: 'make the background white',
      reason: 'cutout' as const,
      part: null,
    };

    render(
      <AskWebRefusal
        refusal={refusal}
        isMacBrowser={false}
        onShowEditorPanels={vi.fn()}
      />,
    );

    expect(screen.getByText(/Cutting this out cleanly needs the Mac app/u)).toBeTruthy();
    expect(screen.getByText(/Apple chip and macOS 15 or later/u)).toBeTruthy();
    expect(screen.queryByRole('link', { name: ASK_WEB_REFUSAL_COPY.getMacApp })).toBeNull();
    expect(screen.getByRole('button', { name: ASK_WEB_REFUSAL_COPY.copyWish })).toBeTruthy();
    expect(screen.getByRole('button', { name: ASK_WEB_REFUSAL_COPY.editByHand })).toBeTruthy();
  });
});
