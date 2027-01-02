// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { getPlatformHost, installPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';
import { MAC_APP_URL } from '@/lib/shell/macAppLink';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { EditorCommandRegistryProvider } from '@/ui/automation/shared/EditorCommandRegistry';
import { MenuBar } from '@/ui/layout/MenuBar';
import { usableSetRequest } from './host/askSetWordRouting';
import { AskWebRefusal, ASK_WEB_REFUSAL_COPY, webAskRefusalSentence } from './AskWebRefusal';
import {
  canRefuseInWebBrowser,
  extractSafePhotoPart,
  extractSafeSetPart,
  hasTransparentGroundInPixels,
  webDeadEndForInstantUnserved,
  webRefusalReasonForSetIntent,
} from './webAskRefusal';
import { inspectInitialLocalSubmissionV1 } from './askFastPath';

const palette = vi.hoisted(() => ({ latest: [] as readonly PaletteCommand[] }));
vi.mock('@/ui/primitives/Tooltip', async importOriginal => ({
  ...(await importOriginal<typeof import('@/ui/primitives/Tooltip')>()),
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => null }));
vi.mock('@/ui/layout/CommandPalette', () => ({
  CommandPalette: ({ commands }: { commands: readonly PaletteCommand[] }) => { palette.latest = commands; return null; },
}));
vi.mock('@/ui/hosted/HostedAccessGate', () => ({ HostedAccountButton: () => null }));
vi.mock('@/ui/layout/lazyEditorChrome', () => ({ NextStepsStripMount: () => null }));

const doc = createBlankDocument(1200, 900, 'photo.jpg');
const originalHost = getPlatformHost();
let realCommands: readonly PaletteCommand[] = [];

beforeAll(async () => {
  act(() => useEditorStore.setState({ document: doc, experienceMode: 'pro', hubOpen: false, showPanels: true }));
  render(<EditorCommandRegistryProvider><MenuBar /></EditorCommandRegistryProvider>);
  fireEvent.keyDown(window, { key: 'k', metaKey: true });
  await waitFor(() => expect(palette.latest.find(c => c.title === 'Image Size')?.keywords).toContain('resample'), { timeout: 20_000 });
  realCommands = palette.latest;
  cleanup();
}, 30_000);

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

describe('hasTransparentGroundInPixels', () => {
  it('reads clear vs opaque ground directly from RGBA pixels', () => {
    const width = 20, height = 20;
    const opaque = new Uint8Array(width * height * 4).fill(255);
    expect(hasTransparentGroundInPixels({ width, height, data: opaque })).toBe(false);

    const cutout = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      const solid = i % width >= 5 && i % width < 15 && i >= 5 * width && i < 15 * width;
      cutout.set(solid ? [180, 120, 80, 255] : [0, 0, 0, 0], i * 4);
    }
    expect(hasTransparentGroundInPixels({ width, height, data: cutout })).toBe(true);
    expect(hasTransparentGroundInPixels(null)).toBe(false);
  });
});

describe('extractSafePhotoPart and extractSafeSetPart with real editor commands', () => {
  it('never offers bogus partial buttons for posters, stickers, or cutout framing', () => {
    expect(realCommands.length).toBeGreaterThan(500);
    expect(extractSafePhotoPart('make a poster with this headline in the free space', doc, null)).toBeNull();
    expect(extractSafePhotoPart('cut out every product and make stickers', doc, null)).toBeNull();
    expect(extractSafePhotoPart('white background, square, 10% margin', doc, null)).toBeNull();
  });

  it('offers one button only when the no-model step is a finished standalone wish', () => {
    expect(extractSafePhotoPart('make it blue and make the background white', doc, null)).toEqual({
      kind: 'photo',
      label: 'Make it blue',
      words: 'make it blue',
    });
    expect(extractSafePhotoPart('crop it square and take the person at the back away', doc, null)).toEqual({
      kind: 'photo',
      label: 'Crop it square',
      words: 'crop it square',
    });
    expect(extractSafePhotoPart('take the stranger out and make it warmer', doc, null)).toEqual({
      kind: 'photo',
      label: 'Make it warmer',
      words: 'make it warmer',
    });
  });

  it('classifies set intents and extracts only standalone on-device set parts', () => {
    const warmer = usableSetRequest(readAskSetRequest('make all photos brighter and warmer', { hasOpenDocument: false, availableSetCount: 5 }), 'make all photos brighter and warmer')!;
    expect(webRefusalReasonForSetIntent(warmer)).toBeNull();

    const stickers = usableSetRequest(readAskSetRequest('cut out every product and make stickers', { hasOpenDocument: false, availableSetCount: 5 }), 'cut out every product and make stickers')!;
    expect(webRefusalReasonForSetIntent(stickers)).toBe('cutout');
    expect(extractSafeSetPart(stickers)).toBeNull();

    const compound = usableSetRequest(readAskSetRequest('make all photos warmer and put them on a white background', { hasOpenDocument: false, availableSetCount: 5 }), 'make all photos warmer and put them on a white background')!;
    expect(webRefusalReasonForSetIntent(compound)).toBe('cutout');
    const part = extractSafeSetPart(compound);
    expect(part?.kind).toBe('set');
    if (part?.kind === 'set') {
      expect(part.intent.backgroundFill).toBeNull();
      expect(part.intent.engineStepWords).toBeNull();
      expect(part.intent.directAdjustmentWords).toBeTruthy();
    }
  });

  it('lets real editor commands and on-device extensions answer instant-unserved turns without refusal', () => {
    for (const wish of ['extend the photo to a square', 'old photo scratches and fade', 'resize to 1200x800', 'export as PNG']) {
      const fast = inspectInitialLocalSubmissionV1({ text: wish, document: doc, photoStatistics: null });
      if (fast.kind === 'instant-unserved') {
        expect(webDeadEndForInstantUnserved({
          wish, document: doc, markedArea: false, isTransparent: false, commands: realCommands,
          brief: fast.brief, refusal: fast.refusal, reply: fast.reply,
        }), wish).toBeNull();
      }
    }
    const takeAway = inspectInitialLocalSubmissionV1({ text: 'take the person at the back away', document: doc, photoStatistics: null });
    expect(takeAway.kind).toBe('instant-unserved');
    if (takeAway.kind === 'instant-unserved') {
      expect(webDeadEndForInstantUnserved({
        wish: 'take the person at the back away', document: doc, markedArea: false, isTransparent: false, commands: realCommands,
        brief: takeAway.brief, refusal: takeAway.refusal, reply: takeAway.reply,
      })).toBe('remove-and-fill');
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

  it('orders Use Simpler Cut-Out second on Mac, first on non-Mac, notes rougher edges and 176 MB download, and hides when unsupported', () => {
    const onSimpler = vi.fn();
    const cutoutRefusal = {
      wish: 'make the background white',
      reason: 'cutout' as const,
      part: null,
      simplerCutout: { kind: 'photo' as const, wish: 'make the background white' },
    };

    // Mac: Get the Mac App -> Use Simpler Cut-Out -> Copy Wish -> Edit by Hand; notes 176 MB when not cached.
    const macRender = render(
      <AskWebRefusal
        refusal={cutoutRefusal}
        isMacBrowser={true}
        canUseSimplerCutout={true}
        cutoutModelOnDevice={false}
        onUseSimplerCutout={onSimpler}
        onShowEditorPanels={vi.fn()}
      />,
    );
    const macActions = [...macRender.container.querySelectorAll('a, button')].map(el => el.textContent?.trim());
    expect(macActions).toEqual([
      ASK_WEB_REFUSAL_COPY.getMacApp,
      ASK_WEB_REFUSAL_COPY.useSimplerCutout,
      ASK_WEB_REFUSAL_COPY.copyWish,
      ASK_WEB_REFUSAL_COPY.editByHand,
    ]);
    expect(macRender.container.querySelector('[data-ask-web-refusal-simpler-note]')?.textContent).toContain('rougher');
    expect(macRender.container.querySelector('[data-ask-web-refusal-simpler-note]')?.textContent).toContain('176 MB');
    fireEvent.click(screen.getByRole('button', { name: ASK_WEB_REFUSAL_COPY.useSimplerCutout }));
    expect(onSimpler).toHaveBeenCalledWith(cutoutRefusal.simplerCutout, true);
    cleanup();

    // Non-Mac with cached model: Use Simpler Cut-Out is FIRST; omits download size.
    const winRender = render(
      <AskWebRefusal
        refusal={cutoutRefusal}
        isMacBrowser={false}
        canUseSimplerCutout={true}
        cutoutModelOnDevice={true}
        onUseSimplerCutout={onSimpler}
        onShowEditorPanels={vi.fn()}
      />,
    );
    const winActions = [...winRender.container.querySelectorAll('a, button')].map(el => el.textContent?.trim());
    expect(winActions).toEqual([
      ASK_WEB_REFUSAL_COPY.useSimplerCutout,
      ASK_WEB_REFUSAL_COPY.copyWish,
      ASK_WEB_REFUSAL_COPY.editByHand,
    ]);
    const cachedNote = winRender.container.querySelector('[data-ask-web-refusal-simpler-note]')?.textContent ?? '';
    expect(cachedNote).toContain('rougher');
    expect(cachedNote).not.toContain('176 MB');
    cleanup();

    // Browser that cannot run simpler cut-out: button and note are absent.
    const noWasmRender = render(
      <AskWebRefusal
        refusal={cutoutRefusal}
        isMacBrowser={true}
        canUseSimplerCutout={false}
        onUseSimplerCutout={onSimpler}
        onShowEditorPanels={vi.fn()}
      />,
    );
    expect(noWasmRender.container.querySelector('[data-ask-web-refusal-simpler]')).toBeNull();
    expect(noWasmRender.container.querySelector('[data-ask-web-refusal-simpler-note]')).toBeNull();
  });
});
