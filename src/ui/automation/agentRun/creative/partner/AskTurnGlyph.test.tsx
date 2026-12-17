// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useEditorStore } from '@/state/editorStore';
import { AskEarlierDivider, AskTurnGlyph, AskTurnMark, useAskKeepStanding, type AskTurnGlyphKind } from './AskTurnGlyph';
import { rememberAskKeepReceipt } from './host/askDocumentConversations';
import { askTurnFate, askTurnKey } from './askTurnFate';
import { ASK_TURN_MARKS_COPY } from './askTurnMarksCopy';

const KINDS: readonly AskTurnGlyphKind[] = ['kept', 'undone', 'draft', 'discarded', 'said'];
type Animated = { animate?: unknown };
const reduce = (matches: boolean) => vi.stubGlobal('matchMedia', (query: string) => ({ matches: matches && query.includes('reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
const spy = () => {
  const animate = vi.fn(function animate(this: Element) { return { cancel: () => undefined } as unknown as Animation; });
  (Element.prototype as Animated).animate = animate;
  return animate;
};

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); delete (Element.prototype as Animated).animate; });

/** Every point a stroke centre passes through that a path names: enough to hold these straight and half-turn shapes to the grid. */
function strokeCentres(d: string): readonly (readonly [number, number])[] {
  const points: [number, number][] = [];
  let x = 0, y = 0;
  for (const [, command, rest] of d.matchAll(/([A-Za-z])([^A-Za-z]*)/gu)) {
    const n = (rest!.match(/-?\d*\.?\d+/gu) ?? []).map(Number);
    if (command === 'M' || command === 'L') for (let i = 0; i < n.length; i += 2) { x = n[i]!; y = n[i + 1]!; points.push([x, y]); }
    else if (command === 'l') for (let i = 0; i < n.length; i += 2) { x += n[i]!; y += n[i + 1]!; points.push([x, y]); }
    else if (command === 'H') { x = n[0]!; points.push([x, y]); }
    else if (command === 'a') { points.push([x + n[0]!, y + n[6]! / 2]); x += n[5]!; y += n[6]!; points.push([x, y]); }
    else throw new Error(`unread path command ${command}`);
  }
  return points;
}

describe('askTurnFate', () => {
  const turn = { id: 'ask-message-1', text: 'Warmer please' };
  const standing = { standing: new Set([askTurnKey(turn)]), undone: new Set<string>() };
  it('reads what became of a request from the flags the session sets', () => {
    expect(askTurnFate(turn, standing)).toBeNull();
    expect(askTurnFate({ ...turn, replyDrafted: true }, standing)).toBeNull();
    expect(askTurnFate({ ...turn, reply: 'Warmer', replyDrafted: true, unkept: true }, standing)).toBe('draft');
    expect(askTurnFate({ ...turn, reply: 'Warmer', replyDrafted: true, unkept: false }, standing)).toBe('kept');
    expect(askTurnFate({ ...turn, reply: 'Warmer', replyDrafted: true }, standing)).toBe('kept');
    expect(askTurnFate({ ...turn, reply: 'Warmer', replyDrafted: true, unkept: false, discarded: true }, standing)).toBe('discarded');
    expect(askTurnFate({ ...turn, discarded: true }, standing)).toBe('discarded');
    expect(askTurnFate({ ...turn, reply: 'Nothing to change.', replyDrafted: false }, standing)).toBe('said');
  });

  it('never claims a reply read back from storage (words only) as kept', () => {
    expect(askTurnFate({ ...turn, reply: 'Warmer' }, standing)).toBe('said');
  });

  it('never says Kept for a Keep that was undone without its draft coming back', () => {
    const kept = { ...turn, reply: 'Warmer', replyDrafted: true, unkept: false };
    // The Keep waits in Redo: the turn says it was undone.
    expect(askTurnFate(kept, { standing: new Set(), undone: new Set([askTurnKey(turn)]) })).toBe('undone');
    // The Keep left History both ways (Redo cleared): whether it stands cannot be known, so no Kept mark.
    expect(askTurnFate(kept, { standing: new Set(), undone: new Set() })).toBe('said');
  });

  it('matches a Keep to the exact turn it settled, never to another turn with the same words', () => {
    const first = { ...turn, reply: 'Warmer', replyDrafted: true, unkept: false };
    const second = { ...first, id: 'ask-message-3' };
    // The second "Warmer please" was kept, then undone; the first one's Keep still stands.
    const keeps = { standing: new Set([askTurnKey(first)]), undone: new Set([askTurnKey(second)]) };
    expect(askTurnFate(first, keeps)).toBe('kept');
    expect(askTurnFate(second, keeps)).toBe('undone');
    // A reused id with other words (a cleared thread) is another turn.
    expect(askTurnFate({ ...first, text: 'Cooler please' }, keeps)).toBe('said');
  });
});

describe('useAskKeepStanding', () => {
  it('reads a Keep whose receipt is written after its command enters History, as a Keep does', () => {
    const turn = { id: 'ask-message-1', text: 'More vivid' };
    const before = useEditorStore.getState().history;
    const command = { label: 'Keep' } as unknown as (typeof before.undoStack)[number];
    const Probe = () => {
      const fate = askTurnFate({ ...turn, reply: 'More vivid, +30 %', replyDrafted: true, unkept: false }, useAskKeepStanding());
      return <span data-fate={fate ?? ''} />;
    };
    try {
      const { container } = render(<Probe />);
      act(() => { useEditorStore.setState({ history: { ...before, undoStack: [command] } }); });
      expect(container.querySelector('span')!.getAttribute('data-fate')).toBe('said');
      act(() => { rememberAskKeepReceipt(command, { restorable: null, requests: [turn.text], turns: [askTurnKey(turn)] }); });
      expect(container.querySelector('span')!.getAttribute('data-fate')).toBe('kept');
    } finally {
      useEditorStore.setState({ history: before });
    }
  });
});

describe('AskTurnGlyph', () => {
  it('draws one mark per kind on the 16-unit grid, with the stroke its size asks for', () => {
    for (const kind of KINDS) for (const size of [12, 14] as const) {
      const { container } = render(<AskTurnGlyph kind={kind} size={size} />);
      const svg = container.querySelector(`svg[data-ask-turn-glyph="${kind}"]`)!;
      expect(svg.getAttribute('viewBox')).toBe('0 0 16 16');
      expect(svg.getAttribute('aria-hidden')).toBe('true');
      expect(Number(svg.getAttribute('stroke-width')) * size / 16).toBeCloseTo(size === 12 ? 1.25 : 1.5, 5);
      expect(svg.childElementCount).toBeGreaterThan(0);
      const centres = [...svg.querySelectorAll('path')].flatMap(path => strokeCentres(path.getAttribute('d')!));
      for (const circle of svg.querySelectorAll('circle')) {
        const [cx, cy, r] = ['cx', 'cy', 'r'].map(name => Number(circle.getAttribute(name))) as [number, number, number];
        centres.push([cx - r, cy - r], [cx + r, cy + r]);
      }
      for (const [x, y] of centres) for (const value of [x, y]) {
        expect(value).toBeGreaterThanOrEqual(2.25);
        expect(value).toBeLessThanOrEqual(13.75);
      }
      cleanup();
    }
  });

  it('tells the five kinds apart by shape, not by colour', () => {
    const shapes = KINDS.map(kind => {
      const { container } = render(<AskTurnGlyph kind={kind} size={12} />);
      const shape = [...container.querySelector('svg')!.children].map(child => `${child.tagName}:${child.getAttribute('d') ?? child.getAttribute('r')}`).join('|');
      cleanup();
      return shape;
    });
    expect(new Set(shapes).size).toBe(KINDS.length);
  });

  it('is an image with a name only when a label is given', () => {
    render(<AskTurnGlyph kind="draft" size={12} label={ASK_TURN_MARKS_COPY.draft} />);
    expect(screen.getByRole('img', { name: ASK_TURN_MARKS_COPY.draft }).getAttribute('aria-hidden')).toBeNull();
  });

  it('draws a kept mark once when asked: ring, then tick, then one swell, in the Ask hue until it settles', () => {
    reduce(false);
    const animate = spy();
    const { container } = render(<AskTurnGlyph kind="kept" size={14} drawn />);
    const svg = container.querySelector('svg')!;
    expect(svg.getAttribute('data-drawn')).toBe('true');
    expect(animate.mock.contexts).toEqual([svg.querySelector('[data-ask-turn-glyph-part="ring"]'), svg.querySelector('[data-ask-turn-glyph-part="tick"]'), svg]);
    expect(animate.mock.calls.map(call => (call as unknown as [unknown, KeyframeAnimationOptions])[1].duration)).toEqual([320, 220, 320]);
    expect(svg.classList.contains('text-ask')).toBe(true);
  });

  it('settles a fresh kept mark from the Ask hue to grey after 900 ms', async () => {
    reduce(false);
    spy();
    vi.useFakeTimers();
    const { container } = render(<AskTurnGlyph kind="kept" size={14} drawn />);
    const svg = container.querySelector('svg')!;
    await vi.advanceTimersByTimeAsync(899);
    expect(svg.classList.contains('text-ask')).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(2); });
    expect(svg.classList.contains('text-ask')).toBe(false);
    expect(svg.classList.contains('text-secondary')).toBe(true);
  });

  it('turns an undone arrow in from -40 degrees over 240 ms', () => {
    reduce(false);
    const animate = spy();
    const { container } = render(<AskTurnGlyph kind="undone" size={14} drawn />);
    expect(animate).toHaveBeenCalledTimes(1);
    const [frames, options] = animate.mock.calls[0] as unknown as [Keyframe[], KeyframeAnimationOptions];
    expect(frames[0]!.transform).toBe('rotate(-40deg)');
    expect(options.duration).toBe(240);
    expect(container.querySelector('svg')!.classList.contains('text-secondary')).toBe(true);
  });

  it('is still unless asked, and for the kinds that have no arrival', () => {
    reduce(false);
    const animate = spy();
    render(<AskTurnGlyph kind="kept" size={14} />);
    for (const kind of ['draft', 'discarded', 'said'] as const) render(<AskTurnGlyph kind={kind} size={12} drawn />);
    expect(animate).not.toHaveBeenCalled();
    expect(document.querySelector('[data-drawn]')).toBeNull();
  });

  it('mounts in its final shape under reduced motion: no drawing, no Ask hue, no animation node', () => {
    reduce(true);
    const animate = spy();
    const { container } = render(<><AskTurnGlyph kind="kept" size={14} drawn /><AskTurnGlyph kind="undone" size={14} drawn /></>);
    expect(animate).not.toHaveBeenCalled();
    expect(container.querySelector('[data-drawn]')).toBeNull();
    expect(container.querySelector('animate, animateTransform, animateMotion')).toBeNull();
    const kept = container.querySelector('[data-ask-turn-glyph="kept"]')!;
    expect(kept.classList.contains('text-secondary')).toBe(true);
    expect(kept.querySelector('[data-ask-turn-glyph-part="tick"]')).not.toBeNull();
  });
});

describe('AskTurnMark', () => {
  it('names a draft, and leaves a discarded or plain turn to the words beside it', () => {
    const { container } = render(<><AskTurnMark fate="draft" /><AskTurnMark fate="discarded" /><AskTurnMark fate="said" /></>);
    expect(screen.getAllByRole('img').map(mark => mark.getAttribute('aria-label'))).toEqual([ASK_TURN_MARKS_COPY.draft]);
    expect(container.querySelectorAll('button')).toHaveLength(0);
    expect(container.querySelector('[data-ask-turn-glyph="draft"]')!.classList.contains('text-ask')).toBe(true);
  });

  it('shows the History panel from a kept turn, as the rail button does, and changes nothing in History', () => {
    const editor = useEditorStore.getState();
    const history = editor.history;
    const focusPanel = vi.spyOn(editor, 'focusPanel').mockImplementation(() => undefined);
    const requestPanelDockFocus = vi.spyOn(editor, 'requestPanelDockFocus').mockImplementation(() => undefined);
    useAgentWorkspaceStore.setState({ askDockExpanded: false });
    try {
      render(<AskTurnMark fate="kept" />);
      const button = screen.getByRole('button', { name: ASK_TURN_MARKS_COPY.showInHistory });
      expect(button.getAttribute('aria-description')).toBe(ASK_TURN_MARKS_COPY.kept);
      fireEvent.click(button);
      expect(useAgentWorkspaceStore.getState().askDockExpanded).toBe(true);
      expect(focusPanel).toHaveBeenCalledWith('history');
      expect(requestPanelDockFocus).toHaveBeenCalledWith('history');
      expect(useEditorStore.getState().history).toBe(history);
    } finally { focusPanel.mockRestore(); requestPanelDockFocus.mockRestore(); useAgentWorkspaceStore.setState({ askDockExpanded: false }); }
  });
});

describe('AskEarlierDivider', () => {
  it('is a named separator that fades in, and is simply there under reduced motion', () => {
    reduce(false);
    const animate = spy();
    render(<AskEarlierDivider />);
    expect(screen.getByRole('separator', { name: ASK_TURN_MARKS_COPY.earlier })).toBeTruthy();
    expect((animate.mock.calls[0] as unknown as [unknown, KeyframeAnimationOptions])[1].duration).toBe(160);
    cleanup();
    reduce(true);
    animate.mockClear();
    render(<AskEarlierDivider />);
    expect(screen.getByRole('separator', { name: ASK_TURN_MARKS_COPY.earlier })).toBeTruthy();
    expect(animate).not.toHaveBeenCalled();
  });

  it('marks a plain reply with the family dot, never a dash that reads as a minus sign before the words', () => {
    const { container } = render(<AskTurnGlyph kind="said" size={12} />);
    const dot = container.querySelector('circle')!;
    expect(['cx', 'cy', 'r', 'fill', 'stroke'].map(name => dot.getAttribute(name))).toEqual(['8', '8', '1.5', 'currentColor', 'none']);
    expect(container.querySelector('path')).toBeNull();
  });
});
