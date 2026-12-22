/**
 * Motion for Ask's composer that the shared grammar (`src/ui/primitives/motion.ts`) does not already give: the words
 * lifting out of the box on Send, and the fade a kept-mounted control uses to come and go without reflowing the row.
 */
import type { CSSProperties } from 'react';
import { motionStill, playMotion } from '@/ui/primitives/motion';

const WORDS_GHOST_LIMIT_MS = 1000;

/**
 * On Send, leaves a one-line, inert copy of the field's words over the field and plays `launch` on it (8 px up and
 * out, in step with the Send glyph), so the words visibly go up toward the thread. It only draws: the caller sends
 * in the same tick, whatever this returns. The copy is `aria-hidden`, `inert`, never focusable, takes no pointer, and
 * is removed on finish, cancel or after one second. Null (and nothing added) under reduced motion, without Web
 * Animations, without words, or where the field has no parent.
 */
export function launchAskComposerWords(field: HTMLTextAreaElement | null, text: string): HTMLElement | null {
  const words = text.replace(/\s+/gu, ' ').trim();
  const parent = field?.parentElement;
  if (!field || !parent || words.length === 0 || motionStill() || typeof field.animate !== 'function') return null;
  // Motion must never stop a send: any failure here only means no copy.
  try { return wordsGhost(field, parent, words); } catch { return null; }
}

function wordsGhost(field: HTMLTextAreaElement, parent: HTMLElement, words: string): HTMLElement | null {
  const font = getComputedStyle(field);
  const ghost = document.createElement('div');
  ghost.textContent = words;
  ghost.setAttribute('aria-hidden', 'true');
  ghost.setAttribute('inert', '');
  ghost.dataset.askComposerWordsGhost = 'true';
  Object.assign(ghost.style, {
    position: 'absolute',
    left: `${field.offsetLeft}px`,
    top: `${field.offsetTop}px`,
    width: `${field.clientWidth}px`,
    margin: '0',
    boxSizing: 'border-box',
    paddingTop: font.paddingTop,
    paddingLeft: font.paddingLeft,
    paddingRight: font.paddingRight,
    fontFamily: font.fontFamily,
    fontSize: font.fontSize,
    fontWeight: font.fontWeight,
    lineHeight: font.lineHeight,
    letterSpacing: font.letterSpacing,
    color: font.color,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    pointerEvents: 'none',
  } satisfies Partial<CSSStyleDeclaration>);
  parent.appendChild(ghost);
  let timer = 0;
  const remove = () => { window.clearTimeout(timer); ghost.remove(); };
  timer = window.setTimeout(remove, WORDS_GHOST_LIMIT_MS);
  try {
    const animation = playMotion(ghost, 'launch');
    if (!animation) { remove(); return null; }
    animation.addEventListener('finish', remove);
    animation.addEventListener('cancel', remove);
  } catch (error) { remove(); throw error; }
  return ghost;
}

/**
 * A control that stays mounted (so the row never reflows) and comes and goes by opacity and visibility over the exit
 * token: ease-out coming in, ease-in going out. Visibility keeps a hidden control out of the accessibility tree and
 * out of hit-testing; the caller also sets `tabIndex={-1}` while hidden. The press and colour timings are
 * `.mo-press`'s own, repeated here because an inline `transition` replaces the class's.
 */
export function askComposerFadeStyle(shown: boolean): CSSProperties {
  const ease = shown ? 'var(--ease-out)' : 'var(--ease-in)';
  return {
    opacity: shown ? 1 : 0,
    visibility: shown ? 'visible' : 'hidden',
    transition: `transform var(--mo-press) var(--ease-out), background-color var(--mo-hover) var(--ease-out), color var(--mo-hover) var(--ease-out), opacity var(--mo-exit) ${ease}, visibility var(--mo-exit) ${ease}`,
  };
}
