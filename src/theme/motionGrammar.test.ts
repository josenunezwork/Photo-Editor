import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { MOTION_EASE, MOTION_MS, MOTION_SCALE } from '@/ui/primitives/motion';

const root = resolve(__dirname, '../..');
const motion = readFileSync(resolve(root, 'src/theme/motion.css'), 'utf8');
const tokens = readFileSync(resolve(root, 'src/theme/tokens.css'), 'utf8');
const darkRoot = tokens.slice(0, tokens.indexOf(":root[data-theme='light']"));
const motionRoot = motion.slice(motion.indexOf(':root{'), motion.indexOf('}'));
const reduced = motion.slice(motion.indexOf('@media (prefers-reduced-motion:reduce)'));

const declared = (block: string, name: string): string => {
  const value = new RegExp(`--${name}:\\s*([^;}]+)`).exec(block)?.[1]?.trim();
  if (value === undefined) throw new Error(`--${name} is not declared`);
  return value;
};
/** A motion token's value, following one alias into tokens.css. */
const resolved = (name: string): string => {
  const value = declared(motionRoot, name);
  const alias = /^var\(--([\w-]+)\)$/.exec(value)?.[1];
  return alias ? declared(darkRoot, alias) : value;
};

describe('motion grammar tokens', () => {
  it('keeps every script duration equal to its CSS token', () => {
    const names: Record<Exclude<keyof typeof MOTION_MS, 'tick'>, string> = {
      press: 'mo-press', swap: 'mo-swap', enter: 'mo-enter', arrive: 'mo-arrive', reveal: 'mo-reveal',
      handoff: 'mo-handoff', exit: 'mo-exit', tempo: 'mo-tempo', stagger: 'mo-stagger',
    };
    for (const [key, name] of Object.entries(names)) expect(resolved(name), name).toBe(`${MOTION_MS[key as keyof typeof names]}ms`);
    expect(motion).toMatch(new RegExp(`\\.mo-tick\\{[^}]*animation:mo-tick ${MOTION_MS.tick}ms`));
    expect(resolved('mo-rise')).toBe('6px');
    expect(Number(resolved('mo-press-scale'))).toBe(MOTION_SCALE.press);
    expect(Number(resolved('mo-confirm-scale'))).toBe(MOTION_SCALE.confirm);
  });

  it('keeps every script easing equal to its CSS curve, with no curve of its own', () => {
    const names: Record<keyof typeof MOTION_EASE, string> = { out: 'ease-out', in: 'ease-in', ai: 'ease-ai', settle: 'ease-ai-settle' };
    for (const [key, name] of Object.entries(names)) expect(declared(darkRoot, name), name).toBe(MOTION_EASE[key as keyof typeof names]);
    expect(motion).not.toContain('cubic-bezier');
  });

  it('collapses each moving token under reduced motion', () => {
    for (const token of ['--mo-press:1ms', '--mo-swap:1ms', '--mo-enter:1ms', '--mo-arrive:1ms', '--mo-exit:1ms', '--mo-rise:0px', '--mo-press-scale:1;', '--mo-confirm-scale:1}']) {
      expect(reduced, token).toContain(token);
    }
  });

  it('animates no layout property in any keyframe', () => {
    const keyframes = [...motion.matchAll(/@keyframes ([\w-]+)\{((?:[^{}]*\{[^}]*\})*)\}/g)];
    expect(keyframes.map(match => match[1])).toEqual(['mo-reveal', 'mo-dismiss', 'mo-confirm', 'mo-tick', 'mo-nudge']);
    for (const [, name, body] of keyframes) {
      expect(body, name).not.toMatch(/(?:^|[{;])\s*(?:width|height|top|left|right|bottom|inset|margin[\w-]*|padding[\w-]*|box-shadow|backdrop-filter)\s*:/);
    }
  });

  it('presses only enabled controls, pauses loops in a hidden tab, and stays within 1.5 kB of boot CSS', () => {
    expect(motion).toContain(':root .mo-press:active:not(:disabled,[aria-disabled=true]){transform:scale(var(--mo-press-scale))}');
    expect(motion).toContain(':root[data-mo-paused] [data-mo-loop]{animation-play-state:paused}');
    expect(motion).toContain('calc(min(var(--mo-i,0),5)*var(--mo-stagger))');
    expect(Buffer.byteLength(motion, 'utf8')).toBeLessThanOrEqual(1536);
    expect(readFileSync(resolve(root, 'src/index.css'), 'utf8')).toContain("@import './theme/energy.css';\n@import './theme/motion.css';\n");
  });
});
